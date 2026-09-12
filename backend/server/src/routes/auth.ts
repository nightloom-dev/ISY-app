import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { authenticateAny, clearSessionCookie, setSessionCookie, waitlistOn } from "../auth.js";
import { prisma } from "../db.js";
import { createExpiringSet, generateToken, hashToken, tokenPreview } from "../tokens.js";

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
const KEYS_PATH = "/settings/api_keys";

const pendingStates = createExpiringSet(STATE_TTL_MS);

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
    throw new Error(payload.error_description ?? payload.error ?? "GitHub rejected the code");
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

  const payload = (await response.json()) as { id?: number; login?: string };
  if (!response.ok || typeof payload.id !== "number" || typeof payload.login !== "string") {
    throw new Error("could not read the GitHub profile");
  }
  return { id: payload.id, login: payload.login };
}

/**
 * `kind` is what the keys screen tells a machine's key from the browser's own
 * session by. The preview is stored here because it cannot be recovered later:
 * after this function returns, only the hash of the token is left.
 */
async function issueToken(userId: string, kind: "cli" | "web"): Promise<string> {
  const token = generateToken();
  await prisma.apiToken.create({
    data: { userId, kind, preview: tokenPreview(token), tokenHash: hashToken(token) },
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

function successPage(
  login: string,
  token: string,
  keysUrl: string,
  waitlisted: boolean,
): string {
  const command = `npx isy init --token ${token}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ISY — connected</title>
<style>
  body { font: 16px/1.6 system-ui, sans-serif; max-width: 42rem; margin: 4rem auto; padding: 0 1.5rem; }
  code { background: #f4f4f5; border-radius: 4px; padding: .15em .4em; }
  pre { background: #f4f4f5; border-radius: 8px; padding: 1rem; overflow-x: auto; }
  .warn { color: #92400e; background: #fef3c7; border-radius: 8px; padding: 1rem; }
</style>
</head>
<body>
<h1>Connected as ${escapeHtml(login)}</h1>
<p>Run this in your terminal to finish the setup:</p>
<pre><code>${escapeHtml(command)}</code></pre>
${
  waitlisted
    ? `<p class="warn">Your account is on the waitlist. Finish the setup anyway: sessions start
uploading the moment access opens.</p>
`
    : ""
}<p class="warn">This token is shown once and grants upload access to your account. Store it in
<code>~/.isy/config.json</code> and nowhere else. Run <code>npx isy logout</code> to revoke it.</p>
<p>Lost it, or setting up a second machine? Every key this account has is at
<a href="${escapeHtml(keysUrl)}">${escapeHtml(keysUrl)}</a> — make one there, revoke one there.</p>
</body>
</html>`;
}

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { web?: string } }>("/auth/github", async (request, reply) => {
    const web = request.query.web !== undefined;
    const config = oauthConfig(web);
    const state = (web ? WEB_STATE_PREFIX : "") + randomUUID();
    pendingStates.issue(state);

    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set("client_id", config.clientId);
    url.searchParams.set("redirect_uri", config.redirectUri);
    url.searchParams.set("state", state);
    // No scopes: GET /user already returns the id and login we need.
    url.searchParams.set("scope", "");

    return reply.redirect(url.toString(), 302);
  });

  app.get<{ Querystring: { code?: string; state?: string; error_description?: string } }>(
    "/auth/github/callback",
    async (request, reply) => {
      const { code, state } = request.query;
      if (!code || !state) {
        return reply.code(400).send({ error: "code and state are required" });
      }
      if (!pendingStates.consume(state)) {
        return reply.code(400).send({ error: "state is unknown or expired, restart the sign-in" });
      }

      // `state` is what survived the round trip, so it — not the host this
      // request happened to arrive on — says which redirect_uri was signed for.
      const web = state.startsWith(WEB_STATE_PREFIX);
      const config = oauthConfig(web);
      const accessToken = await exchangeCode(code, config);
      const githubUser = await fetchGithubUser(accessToken);

      const user = await prisma.user.upsert({
        where: { githubId: githubUser.id },
        // With the waitlist off nobody waits, and nobody should find themselves
        // waiting the day it is turned back on.
        create: {
          githubId: githubUser.id,
          githubLogin: githubUser.login,
          ...(waitlistOn() ? {} : { admittedAt: new Date() }),
        },
        update: { githubLogin: githubUser.login },
      });

      const admitted = user.admittedAt !== null || !waitlistOn();

      const token = await issueToken(user.id, web ? "web" : "cli");
      request.log.info({ userId: user.id, login: user.githubLogin, admitted }, "issued api token");

      if (web) {
        // Same token as the CLI gets, kept in an HttpOnly cookie so the browser
        // never has to hold it in reachable storage.
        setSessionCookie(reply, token, config.redirectUri.startsWith("https:"));
        // The dashboard, not the landing: it is also the page that tells a
        // waitlisted account where it stands.
        return reply
          .header("cache-control", "no-store")
          .redirect(`${webBaseUrl()}/dashboard`, 302);
      }

      return reply
        .type("text/html; charset=utf-8")
        .header("cache-control", "no-store")
        .send(successPage(user.githubLogin, token, `${webBaseUrl()}${KEYS_PATH}`, !admitted));
    },
  );

  // The dashboard's sign-out: revoke the token the cookie carries, then drop it.
  app.post("/auth/logout", { onRequest: authenticateAny }, async (request, reply) => {
    await prisma.apiToken.update({
      where: { id: request.auth!.tokenId },
      data: { revokedAt: new Date() },
    });
    clearSessionCookie(reply);
    return reply.code(204).send();
  });
}
