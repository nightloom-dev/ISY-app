import type { FastifyInstance } from "fastify";
import { PLANS } from "../account.js";
import { authenticateAny, clearSessionCookie, userTier } from "../auth.js";
import type { AuthContext } from "../auth.js";
import { prisma } from "../db.js";
import { createRateLimiter, generateToken, hashToken, tokenPreview } from "../tokens.js";

/**
 * The keys an account signs with. A key is what `isy init` binds a machine
 * with, and it is the same `ApiToken` the dashboard's cookie carries — one
 * grant, one thing to revoke (`auth.ts`). So the list shows the browser's own
 * session too, marked as such: a screen that offers to revoke every active key
 * has to name the one that would sign the reader out.
 *
 * The token itself leaves the server once, in the response that created it.
 * Everything after that is the name, the ends of the string, and the two dates.
 *
 * `authenticateAny`, not `authenticate`: an account still on the waitlist may
 * hold a key already — the CLI flow of `/auth/github` issues one and tells it
 * to finish the setup anyway — so refusing it this screen would hide a grant it
 * has rather than withhold one it does not. What the waitlist holds back is the
 * upload (`routes/sessions.ts`), and that gate is untouched.
 */

/**
 * How many keys this plan may have out at once (`account.ts:PLANS`). A personal
 * plan gets one, which is a key that can be replaced rather than collected:
 * revoke, then create. Several is what Team is for.
 *
 * Only `cli` keys count. The browser's own session is a row in the same table
 * (see above), and counting it would leave an account on a one-key plan unable
 * to issue the one key it is paying for.
 */
const MAX_NAME_LENGTH = 64;
const CREATE_LIMIT_PER_HOUR = 20;

const createLimiter = createRateLimiter(CREATE_LIMIT_PER_HOUR, 60 * 60 * 1000);

const KEY_FIELDS = {
  id: true,
  name: true,
  kind: true,
  preview: true,
  createdAt: true,
  lastUsedAt: true,
} as const;

export interface KeyRow {
  id: string;
  name: string | null;
  kind: string;
  preview: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
}

export interface ApiKey {
  id: string;
  name: string | null;
  kind: "cli" | "web";
  preview: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  /** The token this request arrived with. Revoking it ends the browser session. */
  current: boolean;
}

/**
 * `kind` is narrowed rather than passed through: it is a free-text column, and
 * a value the UI does not know would fall through its labels as a blank badge.
 */
export function serializeKey(row: KeyRow, currentTokenId: string): ApiKey {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind === "web" ? "web" : "cli",
    preview: row.preview,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    current: row.id === currentTokenId,
  };
}

/**
 * Trimmed, folded and bounded. Anything that comes to nothing is stored as
 * null: a row labelled with a string of spaces reads as a bug, and "unnamed" is
 * a thing the screen already knows how to print.
 */
export function cleanKeyName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ").slice(0, MAX_NAME_LENGTH);
  return name.length > 0 ? name : null;
}

export type IssuedKey =
  | { ok: true; token: string; key: ApiKey }
  | { ok: false; status: number; error: string; retryAfter?: string };

/**
 * Mint one `cli` key, plan and rate limit included.
 *
 * Two doors reach it: this screen's form, and the pairing a waiting `isy init`
 * opened (`routes/pairing.ts`). One function rather than two, because both
 * spend the same allowance — a second copy would be a second budget, and the
 * plan's one key would quietly become two.
 */
export async function issueCliKey(auth: AuthContext, name: unknown): Promise<IssuedKey> {
  // Per account, not per token: a script that lost its key and keeps asking
  // for another would otherwise get a fresh budget with every one it made.
  if (!createLimiter(auth.userId)) {
    return {
      ok: false,
      status: 429,
      error: `rate limit is ${CREATE_LIMIT_PER_HOUR} new keys per hour`,
      retryAfter: "3600",
    };
  }

  const max = PLANS[await userTier(auth.userId)].keys;
  const active = await prisma.apiToken.count({
    where: { userId: auth.userId, kind: "cli", revokedAt: null },
  });
  if (active >= max) {
    return {
      ok: false,
      status: 409,
      error:
        max === 1
          ? "this plan has one key, revoke it to issue another"
          : `${max} keys are active already, revoke one first`,
    };
  }

  const token = generateToken();
  const row = await prisma.apiToken.create({
    data: {
      userId: auth.userId,
      name: cleanKeyName(name),
      kind: "cli",
      preview: tokenPreview(token),
      tokenHash: hashToken(token),
    },
    select: KEY_FIELDS,
  });

  return { ok: true, token, key: serializeKey(row, auth.tokenId) };
}

export async function registerKeyRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/keys", { onRequest: authenticateAny }, async (request) => {
    const auth = request.auth!;
    const rows = await prisma.apiToken.findMany({
      where: { userId: auth.userId, revokedAt: null },
      orderBy: { createdAt: "desc" },
      select: KEY_FIELDS,
    });
    const max = PLANS[await userTier(auth.userId)].keys;
    // The screen is reachable while the account waits (see above), so it has to
    // be able to say so: a key that works and uploads that do not is the one
    // thing about this page a waitlisted reader would otherwise get wrong.
    return {
      keys: rows.map((row) => serializeKey(row, auth.tokenId)),
      max,
      waitlisted: !auth.admitted,
    };
  });

  /**
   * No body schema: the name is optional, and Fastify has nothing to validate
   * against when a client sends no body at all. `cleanKeyName` takes `unknown`
   * for the same reason the settings route does — what is stored is what came
   * back, not what was sent.
   */
  app.post<{ Body: { name?: unknown } | undefined }>(
    "/api/v1/keys",
    { onRequest: authenticateAny },
    async (request, reply) => {
      const auth = request.auth!;
      const issued = await issueCliKey(auth, request.body?.name);
      if (!issued.ok) {
        const answer = reply.code(issued.status);
        if (issued.retryAfter) answer.header("retry-after", issued.retryAfter);
        return answer.send({ error: issued.error });
      }

      request.log.info({ userId: auth.userId, keyId: issued.key.id }, "created an api key");
      // The one response that carries the token. It is not stored, so this is
      // also the only chance the caller has to keep it.
      return reply
        .code(201)
        .header("cache-control", "no-store")
        .send({ token: issued.token, key: issued.key });
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/v1/keys/:id",
    { onRequest: authenticateAny },
    async (request, reply) => {
      const auth = request.auth!;
      // Scoped by owner inside the write rather than read first and checked:
      // one statement cannot revoke a key that stopped being this user's in
      // between, and someone else's key reads as missing rather than forbidden.
      const { count } = await prisma.apiToken.updateMany({
        where: { id: request.params.id, userId: auth.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (count === 0) return reply.code(404).send({ error: "no such key" });

      request.log.info({ userId: auth.userId, keyId: request.params.id }, "revoked an api key");

      // Revoking the key this browser is signed in with: drop the cookie in the
      // same response, or every request after it carries a token the server has
      // already refused and the sign-in never comes.
      if (request.params.id === auth.tokenId) clearSessionCookie(reply);
      return reply.code(204).send();
    },
  );
}
