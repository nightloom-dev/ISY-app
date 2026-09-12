import type { FastifyReply, FastifyRequest } from "fastify";
import { parseTier } from "./account.js";
import type { Tier } from "./account.js";
import { prisma } from "./db.js";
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
  githubId: number;
  githubLogin: string;
  /** False while the account is on the waitlist and the waitlist is on. */
  admitted: boolean;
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

/** `ISY_WAITLIST=off` lets every signed-in account through, as before the waitlist. */
export function waitlistOn(): boolean {
  return process.env.ISY_WAITLIST !== "off";
}

/**
 * Runs on `onRequest`, before the body is read, so an unauthenticated client
 * cannot make us buffer 50 MB.
 *
 * Says who is asking, not whether they are let in: `/api/v1/me` and sign-out
 * have to work for an account that is still on the waitlist.
 */
export async function authenticateAny(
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
    githubId: record.user.githubId,
    githubLogin: record.user.githubLogin,
    admitted: record.user.admittedAt !== null || !waitlistOn(),
  };

  await prisma.apiToken.update({
    where: { id: record.id },
    data: { lastUsedAt: new Date() },
  });
}

/**
 * The guard for everything else: a known token of an account that is let in.
 * 403 rather than 401 for the waitlist: the token is fine, and a client that
 * reads 401 as "sign in again" would loop through GitHub forever.
 */
export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  await authenticateAny(request, reply);
  if (request.auth && !request.auth.admitted) {
    await reply.code(403).send({ error: "waitlisted" });
  }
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
 * therefore only ever sees a known, admitted account.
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
 * `User.plan` is what they fall back to when they leave it, which is why the
 * seat wins rather than the more generous of the two — a team seat is a plan
 * someone else is paying for.
 */
export async function userTier(userId: string): Promise<Tier> {
  const row = await prisma.user.findUnique({
    where: { id: userId },
    select: { plan: true, membership: { select: { workspace: { select: { plan: true } } } } },
  });
  return parseTier(row?.membership?.workspace.plan ?? row?.plan);
}

/**
 * The repositories this user may look at.
 *
 * `Analysis` has no owner: it is keyed by repository, and a pull request can be
 * analysed from sessions several people uploaded. The only link a user has to a
 * repository is having uploaded a session for it, so that is the scope.
 *
 * ponytail: this is "whoever uploaded, sees" — not GitHub's permission model.
 * Replace with installation membership once an `Installation` table exists.
 */
export async function userRepos(userId: string): Promise<string[]> {
  return reposOf([userId]);
}

/**
 * The same scope for several people at once: a workspace's pool is counted over
 * everything its seats have uploaded (`billing.ts:poolUsage`).
 */
export async function reposOf(userIds: readonly string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = await prisma.session.findMany({
    where: { userId: { in: [...userIds] } },
    distinct: ["repoFullName"],
    select: { repoFullName: true },
  });
  return rows.map((row) => row.repoFullName);
}
