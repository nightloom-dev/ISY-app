import { createHmac, timingSafeEqual } from "node:crypto";

/** Actions the analysis reacts to (§6.1). Everything else is noise. */
const ANALYZED_ACTIONS = new Set(["opened", "synchronize", "reopened", "ready_for_review"]);

declare module "fastify" {
  interface FastifyRequest {
    /** Exactly the bytes the client sent — the webhook signature covers those, not the parsed body. */
    rawBody?: Buffer;
  }
}

export interface AnalyzePrPayload {
  repoFullName: string;
  prNumber: number;
  prHeadSha: string;
  installationId: number;
}

/** Checks `X-Hub-Signature-256` against the raw body (§6.2). */
export function verifySignature(secret: string, body: Buffer, header: string | undefined): boolean {
  if (!header) return false;
  const digest = createHmac("sha256", secret).update(body).digest("hex");
  const expected = Buffer.from(`sha256=${digest}`);
  const received = Buffer.from(header);
  // timingSafeEqual throws on differing lengths, so the length check has to come first.
  return expected.length === received.length && timingSafeEqual(expected, received);
}

interface PullRequestEvent {
  action?: string;
  number?: number;
  pull_request?: { draft?: boolean; head?: { sha?: string } };
  repository?: { full_name?: string };
  installation?: { id?: number };
}

/**
 * Turns a `pull_request` event into a job payload, or `undefined` when the event
 * is not worth queueing.
 */
export function analyzePrJob(event: unknown): AnalyzePrPayload | undefined {
  const {
    action,
    number,
    pull_request: pullRequest,
    repository,
    installation,
  } = (event ?? {}) as PullRequestEvent;

  if (!action || !ANALYZED_ACTIONS.has(action)) return undefined;
  // Drafts stay silent until they are marked ready (§6.2).
  if (pullRequest?.draft && action !== "ready_for_review") return undefined;

  const repoFullName = repository?.full_name;
  const prHeadSha = pullRequest?.head?.sha;
  const installationId = installation?.id;
  if (
    !repoFullName ||
    !prHeadSha ||
    typeof number !== "number" ||
    typeof installationId !== "number"
  ) {
    return undefined;
  }

  return { repoFullName, prNumber: number, prHeadSha, installationId };
}
