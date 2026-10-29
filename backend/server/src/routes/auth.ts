import { randomUUID, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { authenticate, clearSessionCookie, readCookie, setSessionCookie } from "../auth.js";
import { normalizeCode, redeemCode } from "../codes.js";
import { prisma } from "../db.js";
import { DEFAULT_RETURN_TO, safeReturnTo } from "../return-to.js";
import { createExpiringMap, generateToken, hashToken, tokenPreview } from "../tokens.js";
import { issueCliKey } from "./keys.js";

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const ACCESS_TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";
const USER_AGENT = "isy-server";
const STATE_TTL_MS = 10 * 60 * 1000;
/**
 * The browser flow ends in a cookie and a redirect, the CLI flow in a page
 * showing the token once. Which one is in play has to survive the round trip to
 * GitHub, and `state` is the only thing that does — so it carries the flag.
 */
const WEB_STATE_PREFIX = "web:";
/** Where the dashboard keeps this account's keys (`frontend/src/app/(app)/settings/api_keys`). */
export const KEYS_PATH = "/settings/api_keys";

/** What a sign-in in flight is carrying besides its own `state`. */
interface Pending {
  /** Where the browser goes afterwards. Empty on the CLI flow, which has no page. */
  returnTo: string;
  /** The referral code the visitor arrived on, if the link carried one. */
  ref?: string;
}

/**
 * `state` and what the sign-in was carrying. The pair has to be stored, not
 * carried: GitHub echoes back whatever it was given, so a `returnTo` read off
 * the callback's own query string is a destination an attacker chose. Bound to
 * the state instead, it can only be the one this server validated when it
 * started the round trip. The referral code rides along for the same reason,
 * and because there is nowhere else to put it: the account it credits does not
 * exist until the callback creates it.
 */
const pendingStates = createExpiringMap<Pending>(STATE_TTL_MS);

/**
 * The same `state`, in a cookie, for the browser flow only.
 *
 * Without it `state` proves the round trip started here but not that it started
 * in *this* browser: an attacker can run the flow against their own GitHub
 * account, stop at the redirect holding a valid `code` and `state`, and lead a
 * victim to the callback — whose browser then gets a cookie for the attacker's
 * account, and whose next few clicks happen inside it. Requiring the state to
 * come back in a cookie as well as in the query binds the two ends together;
 * `SameSite=Lax` still sends it, because the callback is a top-level GET.
 *
 * Two sign-ins started in one browser leave only the newer one working — the
 * older tab's cookie is overwritten. That is the honest cost, and it is smaller
 * than the hole.
 *
 * The CLI flow does not get one: its browser is not where the token ends up,
 * and there is no session to plant.
 */
const STATE_COOKIE = "isy_oauth_state";

function setStateCookie(reply: FastifyReply, state: string, secure: boolean): void {
  const attributes = [
    `${STATE_COOKIE}=${encodeURIComponent(state)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    // Outlives nothing: the same ten minutes the state itself gets.
    `Max-Age=${Math.floor(STATE_TTL_MS / 1000)}`,
  ];
  if (secure) attributes.push("Secure");
  reply.header("set-cookie", attributes.join("; "));
}

function clearStateCookie(reply: FastifyReply): void {
  reply.header("set-cookie", `${STATE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

/** Constant-time, because the comparison is between two secrets. */
function sameState(a: string | undefined, b: string): boolean {
  if (a === undefined) return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Why a sign-in ended early, in the vocabulary `/signin` prints. The browser
 * gets this code and nothing else: GitHub's own answer can carry the code or
 * the token it refused, and that belongs in the log.
 */
type SignInFailure = "state_expired" | "github_denied" | "exchange_failed" | "profile_failed";

/** The same failures for the CLI flow, which has no page to redirect to. */
const FAILURE_MESSAGE: Record<SignInFailure, string> = {
  state_expired: "state is unknown or expired, restart the sign-in",
  github_denied: "GitHub did not authorise the sign-in",
  exchange_failed: "GitHub rejected the code, restart the sign-in",
  profile_failed: "could not read the GitHub profile",
};

interface OauthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** Where the dashboard lives. Same origin as the API unless it is deployed apart. */
export function webBaseUrl(): string {
  const url = process.env.PUBLIC_WEB_URL ?? process.env.PUBLIC_BASE_URL;
  if (!url) throw new Error("PUBLIC_WEB_URL or PUBLIC_BASE_URL must be set");
  return url.replace(/\/+$/, "");
}

/**
 * The sign-in page, carrying why it is being shown again. `returnTo` rides
 * along so "Try again" still knows where the visitor was headed — it is only
 * ever a value `safeReturnTo` already passed, never one off this request.
 *
 * Which means `state_expired` is the one failure that cannot carry it: the
 * destination lived in the binding that just expired. Retrying from there ends
 * at the default, and that is the cost of not reading it off the callback.
 */
function signInUrl(failure: SignInFailure, returnTo: string): string {
  const query = new URLSearchParams({ error: failure });
  if (returnTo && returnTo !== DEFAULT_RETURN_TO) query.set("returnTo", returnTo);
  return `${webBaseUrl()}/signin?${query.toString()}`;
}

/**
 * `web` decides which host GitHub sends the browser back to, and that decides
 * which host the session cookie lands on. The dashboard proxies `/auth/*` to
 * the API (`frontend/next.config.ts`), so the browser flow has to come back
 * through the dashboard's origin — a cookie set on the API host is one the
 * dashboard never sees, and the sign-in loops forever. The CLI flow ends on a
 * page the API serves itself, so it keeps the API host.
 *
 * Both callback URLs have to be registered on the GitHub OAuth app when the two
 * are deployed apart; on one host they are the same string.
 */
function oauthConfig(web = false): OauthConfig {
  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET;
  const baseUrl = process.env.PUBLIC_BASE_URL;
  if (!clientId || !clientSecret || !baseUrl) {
    throw new Error(
      "GITHUB_OAUTH_CLIENT_ID, GITHUB_OAUTH_CLIENT_SECRET and PUBLIC_BASE_URL must be set",
    );
  }
  const host = web ? webBaseUrl() : baseUrl.replace(/\/+$/, "");
  return {
    clientId,
    clientSecret,
    redirectUri: `${host}/auth/github/callback`,
  };
}

async function exchangeCode(code: string, config: OauthConfig): Promise<string> {
  const response = await fetch(ACCESS_TOKEN_URL, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "user-agent": USER_AGENT,
    },
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      code,
    }),
  });

  const payload = (await response.json()) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };

  if (!response.ok || !payload.access_token) {
    // The status belongs in the message: the browser is only ever told
    // `exchange_failed`, so this line is the whole diagnosis.
    const said = payload.error_description ?? payload.error ?? "no access_token in the answer";
    throw new Error(`GitHub rejected the code (${response.status}): ${said}`);
  }
  return payload.access_token;
}

async function fetchGithubUser(accessToken: string): Promise<{ id: number; login: string }> {
  const response = await fetch(USER_URL, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${accessToken}`,
      "user-agent": USER_AGENT,
    },
  });

  const payload = (await response.json()) as { id?: number; login?: string; message?: string };
  if (!response.ok || typeof payload.id !== "number" || typeof payload.login !== "string") {
    // Same reason as above, and here the status is the only thing that tells a
    // revoked token (401) from a rate limit (403) from a body we cannot read.
    const said = payload.message ? `: ${payload.message}` : "";
    throw new Error(`could not read the GitHub profile (${response.status}${said})`);
  }
  return { id: payload.id, login: payload.login };
}

/**
 * The browser's own session. `kind` is what the keys screen tells it from a
 * machine's key by; a machine's key is `routes/keys.ts:issueCliKey`'s to mint,
 * because the plan counts those. The preview is stored here because it cannot
 * be recovered later: after this function returns, only the hash of the token
 * is left.
 */
async function issueToken(userId: string): Promise<string> {
  const token = generateToken();
  await prisma.apiToken.create({
    data: { userId, kind: "web", preview: tokenPreview(token), tokenHash: hashToken(token) },
  });
  return token;
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char,
  );
}

/** Where the CLI flow ends: a page this server renders itself, with a key or without one. */
function cliPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ISY — ${title}</title>
<style>
  body { font: 16px/1.6 system-ui, sans-serif; max-width: 42rem; margin: 4rem auto; padding: 0 1.5rem; }
  code { background: #f4f4f5; border-radius: 4px; padding: .15em .4em; }
  pre { background: #f4f4f5; border-radius: 8px; padding: 1rem; overflow-x: auto; }
  .warn { color: #92400e; background: #fef3c7; border-radius: 8px; padding: 1rem; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

function successPage(login: string, token: string, keysUrl: string): string {
  const command = `npx @nightloom/isy init --token ${token}`;
  return cliPage(
    "connected",
    `<h1>Connected as ${escapeHtml(login)}</h1>
<p>Run this in your terminal to finish the setup:</p>
<pre><code>${escapeHtml(command)}</code></pre>
<p class="warn">This token is shown once and grants access to your account. Store it in
<code>~/.isy/config.json</code> and nowhere else. <code>npx @nightloom/isy logout</code> only deletes it
from that file: the token stays valid until you revoke it at the address below.</p>
<p>Lost it, or setting up a second machine? Every key this account has is at
<a href="${escapeHtml(keysUrl)}">${escapeHtml(keysUrl)}</a> — make one there, revoke one there.</p>`,
  );
}

/**
 * The plan's key limit or the hourly cap said no. The keys screen is the way
 * on: revoking a key there makes room, and a key made there can be pasted into
 * the terminal that is waiting for this page.
 */
function refusedPage(login: string, error: string, keysUrl: string): string {
  return cliPage(
    "no key issued",
    `<h1>Signed in as ${escapeHtml(login)}</h1>
<p class="warn">No key issued: ${escapeHtml(error)}.</p>
<p>Every key this account has is at
<a href="${escapeHtml(keysUrl)}">${escapeHtml(keysUrl)}</a> — revoke one there to make room, then
make one there and paste it into the terminal.</p>`,
  );
}

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { web?: string; returnTo?: string; ref?: string } }>(
    "/auth/github",
    async (request, reply) => {
      const web = request.query.web !== undefined;
      const config = oauthConfig(web);
      const state = (web ? WEB_STATE_PREFIX : "") + randomUUID();
      // Validated here rather than on the callback, so the only `returnTo` that
      // can ever reach a `Location` header is one this server already approved.
      pendingStates.issue(state, {
        returnTo: web ? safeReturnTo(request.query.returnTo) : "",
        // Shaped here and looked up after the account exists: an unknown code
        // is simply not carried, and a known one still has to survive the round
        // trip before it is worth anything.
        ref: normalizeCode(request.query.ref),
      });
      if (web) setStateCookie(reply, state, config.redirectUri.startsWith("https:"));

      const url = new URL(AUTHORIZE_URL);
      url.searchParams.set("client_id", config.clientId);
      url.searchParams.set("redirect_uri", config.redirectUri);
      url.searchParams.set("state", state);
      // No scopes: GET /user already returns the id and login we need.
      url.searchParams.set("scope", "");

      return reply.redirect(url.toString(), 302);
    },
  );

  app.get<{
    Querystring: {
      code?: string;
      state?: string;
      error?: string;
      error_description?: string;
    };
  }>(
    "/auth/github/callback",
    async (request, reply) => {
      // Narrowed rather than destructured: a repeated query parameter arrives
      // as an array, and every string method below would throw on one.
      const code = typeof request.query.code === "string" ? request.query.code : undefined;
      const state = typeof request.query.state === "string" ? request.query.state : undefined;
      // `state` is what survived the round trip, so it — not the host this
      // request happened to arrive on — says which redirect_uri was signed for.
      // It says so even when it is no longer pending: the prefix is enough to
      // send the failure to a page instead of to raw JSON. Forging the prefix
      // buys nothing — the reply is the sign-in page either way.
      const web = state?.startsWith(WEB_STATE_PREFIX) ?? false;
      // Consumed before anything can go wrong, so a state is one-shot however
      // the attempt ends. `undefined` means it was never issued here, or the
      // ten minutes ran out.
      const pending = state ? pendingStates.consume(state) : undefined;
      const returnTo = pending?.returnTo || DEFAULT_RETURN_TO;

      /** The one way out of this handler that is not a signed-in browser. */
      const fail = (failure: SignInFailure, detail?: unknown) => {
        request.log.warn({ err: detail, failure, web }, "github sign-in failed");
        if (!web) return reply.code(400).send({ error: FAILURE_MESSAGE[failure] });
        clearStateCookie(reply);
        return reply
          .header("cache-control", "no-store")
          .redirect(signInUrl(failure, returnTo), 302);
      };

      // GitHub says no by redirecting here with a reason instead of a code —
      // the user pressing Cancel on the consent screen is the common one.
      if (request.query.error) {
        // Straight off the query, so it is as long as the sender cares to make
        // it; the log takes a clamped copy rather than whatever arrived.
        const said = request.query.error_description ?? request.query.error;
        return fail("github_denied", typeof said === "string" ? said.slice(0, 200) : said);
      }
      // Split rather than combined: these are the only two failures whose
      // detail we write ourselves, so collapsing them would put a wrong reason
      // in the log for free.
      if (!state) return fail("state_expired", "no state on the callback");
      if (!code) return fail("exchange_failed", "no code on the callback");
      if (pending === undefined) return fail("state_expired");
      // Back through this server, and back through the browser that started it
      // — see STATE_COOKIE for what the second half is worth.
      if (web && !sameState(readCookie(request.headers.cookie, STATE_COOKIE), state)) {
        return fail("state_expired", "state did not come back in the cookie that issued it");
      }

      const config = oauthConfig(web);

      let accessToken: string;
      try {
        accessToken = await exchangeCode(code, config);
      } catch (error) {
        // The body of GitHub's answer can carry the code it refused; it goes to
        // the log, and the browser gets nothing but the failure's name.
        return fail("exchange_failed", error);
      }

      let githubUser: { id: number; login: string };
      try {
        githubUser = await fetchGithubUser(accessToken);
      } catch (error) {
        return fail("profile_failed", error);
      }

      const before = await prisma.user.findUnique({
        where: { githubId: githubUser.id },
        select: { id: true },
      });

      const user = await prisma.user.upsert({
        where: { githubId: githubUser.id },
        create: { githubId: githubUser.id, githubLogin: githubUser.login },
        update: { githubLogin: githubUser.login },
      });

      // Only a brand new account. A referral pays for somebody arriving, and an
      // account that was already here arrived on its own — a link that worked
      // on every sign-in would be an account paying itself from a second
      // browser. Failures are swallowed on purpose: a code that has expired or
      // run out must not turn a sign-in that worked into an error page.
      if (!before && pending?.ref) {
        try {
          const redeemed = await redeemCode(user.id, pending.ref);
          request.log.info(
            { userId: user.id, ref: pending.ref, refusal: redeemed.refusal ?? null },
            "referral code on a new account",
          );
        } catch (error) {
          request.log.warn({ err: error, ref: pending.ref }, "could not redeem the referral code");
        }
      }

      if (web) {
        const token = await issueToken(user.id);
        request.log.info({ userId: user.id, login: user.githubLogin }, "issued api token");
        // Same token as the CLI gets, kept in an HttpOnly cookie so the browser
        // never has to hold it in reachable storage.
        setSessionCookie(reply, token, config.redirectUri.startsWith("https:"));
        // Spent, and Fastify appends rather than replaces `set-cookie`, so it
        // leaves with the session cookie rather than lingering for ten minutes.
        clearStateCookie(reply);
        return reply
          .header("cache-control", "no-store")
          .redirect(webBaseUrl() + returnTo, 302);
      }

      // A machine's key, minted where the keys screen and the pairing mint
      // theirs. Made here directly, every visit would be one more active key
      // past the plan's limit and outside the hourly cap.
      const keysUrl = `${webBaseUrl()}${KEYS_PATH}`;
      const issued = await issueCliKey({ userId: user.id }, undefined);
      if (!issued.ok) {
        const answer = reply.code(issued.status).type("text/html; charset=utf-8");
        if (issued.retryAfter) answer.header("retry-after", issued.retryAfter);
        return answer.send(refusedPage(user.githubLogin, issued.error, keysUrl));
      }
      request.log.info({ userId: user.id, login: user.githubLogin }, "issued api token");

      return reply
        .type("text/html; charset=utf-8")
        .header("cache-control", "no-store")
        .send(successPage(user.githubLogin, issued.token, keysUrl));
    },
  );

  // The dashboard's sign-out: revoke the token the cookie carries, then drop it.
  app.post("/auth/logout", { onRequest: authenticate }, async (request, reply) => {
    await prisma.apiToken.update({
      where: { id: request.auth!.tokenId },
      data: { revokedAt: new Date() },
    });
    clearSessionCookie(reply);
    return reply.code(204).send();
  });
}
