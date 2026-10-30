import type { FastifyReply, FastifyRequest } from "fastify";
import { effectiveTier, parseTier } from "./account.js";
import type { Tier } from "./account.js";
import { prisma } from "./db.js";
import { worksOn } from "./github.js";
import { bearerToken, hashToken } from "./tokens.js";

/**
 * One guard for every authenticated route. The CLI sends `Authorization:
 * Bearer`, the browser sends a cookie, and both carry the same `ApiToken` — a
 * second session model would be a second thing to revoke.
 */
export const SESSION_COOKIE = "isy_token";

export interface AuthContext {
  userId: string;
  tokenId: string;
  /** `cli` for a machine's key, `web` for the browser's session (`routes/auth.ts:issueToken`). */
  kind: string;
  githubId: number;
  githubLogin: string;
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

/**
 * ponytail: cookies read by hand, no dependency. There are two of them now —
 * the session and the OAuth state — which is still not enough to be worth
 * @fastify/cookie; swap it in the day one of them needs signing.
 */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    if (value.length === 0) return undefined;
    try {
      return decodeURIComponent(value);
    } catch {
      // Anyone can send `%zz`, and an exception here would be a 500 on every
      // request carrying it. A cookie we cannot decode is one we do not have.
      return undefined;
    }
  }
  return undefined;
}

export function cookieToken(header: string | undefined): string | undefined {
  return readCookie(header, SESSION_COOKIE);
}

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean): void {
  const attributes = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    // The token itself never expires; the cookie outliving the browser session
    // is what keeps the dashboard from asking for GitHub on every visit.
    `Max-Age=${60 * 60 * 24 * 30}`,
  ];
  if (secure) attributes.push("Secure");
  reply.header("set-cookie", attributes.join("; "));
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.header("set-cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

/**
 * Runs on `onRequest`, before the body is read, so an unauthenticated client
 * cannot make us buffer 50 MB.
 */
export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const token = bearerToken(request.headers.authorization) ?? cookieToken(request.headers.cookie);
  if (!token) {
    await reply.code(401).send({ error: "Authorization: Bearer <token> is required" });
    return;
  }

  const record = await prisma.apiToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });

  if (!record || record.revokedAt) {
    // A stale cookie is the common case here; drop it so the browser stops sending it.
    if (!bearerToken(request.headers.authorization)) clearSessionCookie(reply);
    await reply.code(401).send({ error: "token is unknown or revoked" });
    return;
  }

  request.auth = {
    userId: record.userId,
    tokenId: record.id,
    kind: record.kind,
    githubId: record.user.githubId,
    githubLogin: record.user.githubLogin,
  };

  await prisma.apiToken.update({
    where: { id: record.id },
    data: { lastUsedAt: new Date() },
  });
}

/**
 * What this user's plan allows, as one read.
 *
 * It lives beside `userRepos` because it answers the same kind of question —
 * what may this account see — and both are asked by routes that have no other
 * reason to touch the user row. The rule itself is in `account.ts`, which stays
 * pure; this is only the lookup.
 */
/**
 * Guards a screen a free plan does not include. Runs after `authenticate` and
 * therefore only ever sees a known account.
 *
 * 402 rather than 403: the request is understood and the caller is who they say
 * they are — what is missing is a plan, and the frontend tells the two apart to
 * decide between an error and an upsell.
 */
export async function requirePaid(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!request.auth) return;
  if ((await userTier(request.auth.userId)) === "free") {
    await reply.code(402).send({ error: "this screen needs a paid plan" });
  }
}

/**
 * The plan this account is on. A seat in a workspace is what the person is on;
 * `User.plan` is what they fall back to when they leave it or its term ends,
 * which is why the seat wins rather than the more generous of the two — a team
 * seat is a plan someone else is paying for.
 */
export async function userTier(userId: string): Promise<Tier> {
  const row = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      plan: true,
      renewsAt: true,
      membership: { select: { workspace: { select: { plan: true, renewsAt: true } } } },
    },
  });
  // A seat has no end date of its own — the workspace is paid for as a whole —
  // so a seat ends when the workspace's term does. Nothing deletes the row
  // then, so a lapsed seat reads as no seat: the holder is back on their own
  // plan, which may still be running (`billing.ts:billingAccounts` agrees).
  const now = new Date();
  const seat = row?.membership
    ? effectiveTier(row.membership.workspace.plan, row.membership.workspace.renewsAt, now)
    : "free";
  return seat !== "free" ? seat : effectiveTier(row?.plan, row?.renewsAt, now);
}

/**
 * Guards the one thing an ordinary account may not do: mint codes other people
 * redeem (`routes/codes.ts`). Runs after `authenticate`, so it only ever sees a
 * known account.
 *
 * The role is a column no route writes — `npm run codes -- admin` does, inside
 * the container. That is the whole answer to "who may issue a code": a person
 * with shell on the server, and the code row names them
 * (`PromoCode.createdById`), so every code that exists has an author who could
 * have made it.
 *
 * 403 rather than 404: pretending the route is not there would only make the
 * one admin who mistyped their way here debug a URL.
 */
export async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!request.auth) return;
  const row = await prisma.user.findUnique({
    where: { id: request.auth.userId },
    select: { role: true },
  });
  if (row?.role !== "admin") {
    await reply.code(403).send({ error: "this account may not issue codes" });
  }
}

/** How long GitHub's answer on who works on a repository stands before it is asked again. */
const ACCESS_TTL_MS = 10 * 60_000;

/** How many of an account's uploaded repositories `userRepos` asks GitHub about. */
export const MAX_READABLE_REPOS = 50;

/**
 * ponytail: per process and never pruned — one entry per account and repository
 * it uploaded for, small on one server. Shared storage once there are several.
 */
const accessAnswers = new Map<string, { allowed: boolean; until: number }>();

async function mayRead(repoFullName: string, login: string, check: typeof worksOn): Promise<boolean> {
  const key = `${login} ${repoFullName}`;
  const known = accessAnswers.get(key);
  if (known && known.until > Date.now()) return known.allowed;
  try {
    const allowed = await check(repoFullName, login);
    accessAnswers.set(key, { allowed, until: Date.now() + ACCESS_TTL_MS });
    return allowed;
  } catch {
    // GitHub not answering is not a "yes": the last answer it gave stands, and
    // without one the repository stays shut until it answers.
    return known?.allowed ?? false;
  }
}

/**
 * The repositories this user may look at: the ones they uploaded a session for
 * that GitHub says they work on.
 *
 * `Analysis` has no owner: it is keyed by repository, and a pull request can be
 * analysed from sessions several people uploaded. An upload is the link, but the
 * name on it is whatever the client sent — counting that alone handed any
 * repository's analyses, transcripts included, to whoever typed its name. So
 * GitHub is asked too (`github.ts:worksOn`), and asked again every
 * `ACCESS_TTL_MS`: someone removed from the repository stops seeing it within
 * minutes. A repository the App is not installed on has nobody to ask and stays
 * shut — which is also why a server with no GitHub App configured shows none.
 *
 * Only the `MAX_READABLE_REPOS` repositories uploaded for most recently are
 * asked about. The names are the client's, and each one GitHub has not answered
 * for lately costs a request made as the App: an account uploading under
 * thousands of made-up names would spend, on every dashboard load, the rate
 * limit every installation's webhooks and comments share.
 *
 * ponytail: a fixed cap — someone working in more repositories than that loses
 * the oldest from the dashboard. Answer from an installation table instead of
 * GitHub to lift it.
 *
 * `check` is there for tests.
 */
export async function userRepos(userId: string, check = worksOn): Promise<string[]> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { githubLogin: true },
  });
  if (!user) return [];
  const recent = await prisma.session.groupBy({
    by: ["repoFullName"],
    where: { userId },
    _max: { updatedAt: true },
    orderBy: { _max: { updatedAt: "desc" } },
    take: MAX_READABLE_REPOS,
  });
  const uploaded = recent.map((row) => row.repoFullName);
  const allowed = await Promise.all(
    uploaded.map((repo) => mayRead(repo, user.githubLogin, check)),
  );
  return uploaded.filter((_, index) => allowed[index]);
}

/**
 * The repositories a pool is counted over (`billing.ts:poolUsage`): the ones an
 * analysis was built from its members' sessions for. Not the names on uploads —
 * those would put another repository's runs on the meter of whoever typed its
 * name, and the meter would tell them how busy it is. Not `userRepos` either:
 * the gate runs before every paid call and must not wait on GitHub, and the
 * database is enough, because a session gets into an analysis only once GitHub
 * said its author works on the repository (`matching.ts:withRepoAccess`).
 *
 * ponytail: `Analysis.sessionIds` has no GIN index, so this scans the table on
 * every gate and upload — fine for thousands of rows. Index it, or keep a
 * user-repository table written at match time, when it is not.
 */
export async function reposOf(userIds: readonly string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const sessions = await prisma.session.findMany({
    where: { userId: { in: [...userIds] } },
    select: { id: true },
  });
  if (sessions.length === 0) return [];
  const rows = await prisma.analysis.findMany({
    where: {
      sessionIds: { hasSome: sessions.map((session) => session.id) },
      // A failed run names what it meant to read, and built nothing from it.
      NOT: { outcome: "error", tokensIn: null },
    },
    distinct: ["repoFullName"],
    select: { repoFullName: true },
  });
  return rows.map((row) => row.repoFullName);
}

/**
 * Every repository this user has uploaded a session for, named as the client
 * named it. Never read through on its own: `userRepos` asks GitHub about each,
 * and the account screen only counts them, to tell a started account from a new one.
 */
export async function uploadedRepos(userId: string): Promise<string[]> {
  const rows = await prisma.session.findMany({
    where: { userId },
    distinct: ["repoFullName"],
    select: { repoFullName: true },
  });
  return rows.map((row) => row.repoFullName);
}
