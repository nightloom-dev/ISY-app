import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "../db.js";
import { bearerToken, createRateLimiter, hashToken } from "../tokens.js";

export const MAX_BODY_BYTES = 50 * 1024 * 1024;

const RATE_LIMIT_PER_HOUR = 60;
const GZIP_MAGIC = 0x1f8b;

interface AuthContext {
  userId: string;
  tokenId: string;
  githubId: number;
  githubLogin: string;
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

const uploadLimiter = createRateLimiter(RATE_LIMIT_PER_HOUR, 60 * 60 * 1000);

/**
 * Runs on `onRequest`, before the body is read, so an unauthenticated client
 * cannot make us buffer 50 MB.
 */
async function authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = bearerToken(request.headers.authorization);
  if (!token) {
    await reply.code(401).send({ error: "Authorization: Bearer <token> is required" });
    return;
  }

  const record = await prisma.apiToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });

  if (!record || record.revokedAt) {
    await reply.code(401).send({ error: "token is unknown or revoked" });
    return;
  }

  request.auth = {
    userId: record.userId,
    tokenId: record.id,
    githubId: record.user.githubId,
    githubLogin: record.user.githubLogin,
  };

  await prisma.apiToken.update({
    where: { id: record.id },
    data: { lastUsedAt: new Date() },
  });
}

async function rateLimit(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const auth = request.auth;
  if (!auth) return;
  if (!uploadLimiter(auth.tokenId)) {
    await reply
      .code(429)
      .header("retry-after", "3600")
      .send({ error: `rate limit is ${RATE_LIMIT_PER_HOUR} uploads per hour` });
  }
}

function dataDir(): string {
  return resolve(process.env.ISY_DATA_DIR ?? "data");
}

/**
 * ponytail: writes to the local disk (a PaaS volume). §5.3 wants S3-compatible
 * storage — swap the body of this function once a bucket exists, `rawPath` is
 * already the only thing the database knows about.
 */
async function storeTranscript(
  userId: string,
  claudeSessionId: string,
  digest: string,
  raw: Buffer,
): Promise<string> {
  const dir = join(dataDir(), "sessions", userId);
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${claudeSessionId}-${digest}.jsonl.gz`);
  await writeFile(path, raw);
  return path;
}

const sessionBodySchema = {
  type: "object",
  required: ["sessionId", "contentHash", "startedAt", "endedAt", "git", "transcript"],
  properties: {
    // Not a URL segment anywhere, but it becomes a filename — keep it boring.
    sessionId: { type: "string", pattern: "^[A-Za-z0-9._-]{1,128}$" },
    contentHash: { type: "string", pattern: "^sha256:[a-f0-9]{64}$" },
    startedAt: { type: "string", minLength: 1 },
    endedAt: { type: "string", minLength: 1 },
    claudeVersion: { type: "string" },
    isyVersion: { type: "string" },
    git: {
      type: "object",
      required: ["remote", "branch", "headSha"],
      properties: {
        remote: { type: "string", pattern: "^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$" },
        branch: { type: "string", minLength: 1, maxLength: 255 },
        headSha: { type: "string", pattern: "^[a-f0-9]{7,40}$" },
        recentShas: {
          type: "array",
          maxItems: 100,
          items: { type: "string", pattern: "^[a-f0-9]{7,40}$" },
        },
      },
    },
    transcript: { type: "string", minLength: 1 },
  },
} as const;

interface SessionBody {
  sessionId: string;
  contentHash: string;
  startedAt: string;
  endedAt: string;
  claudeVersion?: string;
  isyVersion?: string;
  git: { remote: string; branch: string; headSha: string; recentShas?: string[] };
  transcript: string;
}

function parseTimestamp(value: string): Date | undefined {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export async function registerSessionRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/me", { onRequest: authenticate }, async (request) => {
    const auth = request.auth!;
    return { id: auth.userId, githubId: auth.githubId, githubLogin: auth.githubLogin };
  });

  app.post<{ Body: SessionBody }>(
    "/api/v1/sessions",
    {
      bodyLimit: MAX_BODY_BYTES,
      onRequest: [authenticate, rateLimit],
      schema: { body: sessionBodySchema },
    },
    async (request, reply) => {
      const auth = request.auth!;
      const body = request.body;

      const startedAt = parseTimestamp(body.startedAt);
      const endedAt = parseTimestamp(body.endedAt);
      if (!startedAt || !endedAt) {
        return reply.code(400).send({ error: "startedAt and endedAt must be ISO-8601 timestamps" });
      }

      const raw = Buffer.from(body.transcript, "base64");
      if (raw.length < 2 || raw.readUInt16BE(0) !== GZIP_MAGIC) {
        return reply.code(400).send({ error: "transcript must be base64-encoded gzip" });
      }

      const digest = body.contentHash.slice("sha256:".length);
      const rawPath = await storeTranscript(auth.userId, body.sessionId, digest, raw);

      const record = {
        userId: auth.userId,
        repoFullName: body.git.remote,
        branch: body.git.branch,
        headSha: body.git.headSha,
        recentShas: body.git.recentShas ?? [],
        startedAt,
        endedAt,
        rawPath,
        sizeBytes: raw.length,
      };

      const identity = {
        claudeSessionId: body.sessionId,
        contentHash: body.contentHash,
      };

      // Re-uploads of the same session overwrite instead of duplicating (§4.2).
      const existing = await prisma.session.findUnique({
        where: { claudeSessionId_contentHash: identity },
        select: { id: true },
      });
      const session = await prisma.session.upsert({
        where: { claudeSessionId_contentHash: identity },
        create: { ...record, ...identity },
        update: record,
      });

      request.log.info(
        { sessionId: session.id, repo: session.repoFullName, bytes: raw.length },
        existing ? "replaced session" : "stored session",
      );

      return reply
        .code(existing ? 200 : 201)
        .send({ id: session.id, deduplicated: Boolean(existing) });
    },
  );
}
