import type { FastifyBaseLogger } from "fastify";
import { CascadeError, runCascade } from "./cascade.js";
import type { CascadeResult } from "./cascade.js";
import { prisma } from "./db.js";
import { installationOctokit, prCommitShas } from "./github.js";
import { deepseekProvider } from "./llm.js";
import { matchSessions } from "./matching.js";
import type { AnalyzePrPayload } from "./webhooks.js";

const ANALYZE_PR = "analyze_pr";
/** Backoff between retries, in order (§5.2). Running out of entries fails the job. */
const RETRY_DELAYS_MS = [1, 5, 25].map((minutes) => minutes * 60_000);
const STALE_LOCK_MS = 15 * 60_000;
const POLL_MS = 2000;

export interface Job {
  id: string;
  kind: string;
  payload: unknown;
  attempts: number;
}

/**
 * Delay before the next attempt, or `undefined` once the retries are spent.
 * `attempts` counts runs including the one that just failed.
 */
export function retryDelayMs(attempts: number): number | undefined {
  return RETRY_DELAYS_MS[attempts - 1];
}

/**
 * Queues an analysis of a PR. A pending job for the same PR is updated in place
 * instead of duplicated, so a burst of pushes costs one analysis (§6.2).
 *
 * ponytail: two webhooks landing at the same millisecond can both miss the
 * pending row and queue twice — the worker would just analyse the PR twice.
 * Add a partial unique index on the payload if that ever shows up in the logs.
 */
export async function enqueueAnalyzePr(payload: AnalyzePrPayload): Promise<string> {
  const pending = await prisma.job.findFirst({
    where: {
      kind: ANALYZE_PR,
      status: "pending",
      AND: [
        { payload: { path: ["repoFullName"], equals: payload.repoFullName } },
        { payload: { path: ["prNumber"], equals: payload.prNumber } },
      ],
    },
    select: { id: true },
  });

  if (pending) {
    await prisma.job.update({ where: { id: pending.id }, data: { payload: { ...payload } } });
    return pending.id;
  }

  const job = await prisma.job.create({ data: { kind: ANALYZE_PR, payload: { ...payload } } });
  return job.id;
}

/** Takes one due job, skipping rows another worker is already holding (§5.2). */
export async function claimJob(): Promise<Job | undefined> {
  const rows = await prisma.$queryRaw<Job[]>`
    UPDATE "Job" SET status = 'running', "lockedAt" = now(), attempts = attempts + 1
    WHERE id = (
      SELECT id FROM "Job"
      WHERE status = 'pending' AND "runAfter" <= now()
      ORDER BY "runAfter"
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, kind, payload, attempts`;
  return rows[0];
}

/** Returns jobs whose worker died mid-run to the queue. */
async function reclaimStale(log: FastifyBaseLogger): Promise<void> {
  const { count } = await prisma.job.updateMany({
    where: { status: "running", lockedAt: { lt: new Date(Date.now() - STALE_LOCK_MS) } },
    data: { status: "pending", lockedAt: null },
  });
  if (count > 0) log.warn({ count }, "returned stale running jobs to the queue");
}

/**
 * Every run of the cascade leaves one row, whatever it decided (§5.1). A PR
 * nobody has a session for leaves a trace in the database and nothing in
 * GitHub — silence is the product decision, not an error (§6.3).
 */
async function recordAnalysis(
  payload: AnalyzePrPayload,
  result: Pick<CascadeResult, "stage" | "sessionIds"> & Partial<CascadeResult>,
  outcome: "silent" | "published" | "error",
  error?: string,
): Promise<void> {
  await prisma.analysis.create({
    data: {
      repoFullName: payload.repoFullName,
      prNumber: payload.prNumber,
      prHeadSha: payload.prHeadSha,
      sessionIds: result.sessionIds,
      stage: result.stage,
      outcome,
      signals: [],
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      costUsd: result.costUsd,
      durationMs: result.durationMs,
      error,
    },
  });
}

async function analyzePr(
  payload: AnalyzePrPayload,
  attempts: number,
  log: FastifyBaseLogger,
): Promise<void> {
  const octokit = await installationOctokit(payload.installationId);
  const commitShas = await prCommitShas(octokit, payload.repoFullName, payload.prNumber);

  const { sessions, matchedBy } = await matchSessions({
    repoFullName: payload.repoFullName,
    branch: payload.branch,
    prCreatedAt: new Date(payload.prCreatedAt),
    commitShas,
  });

  const context = {
    repo: payload.repoFullName,
    prNumber: payload.prNumber,
    commits: commitShas.length,
    sessions: sessions.length,
    matchedBy,
  };

  if (sessions.length === 0) {
    await recordAnalysis(payload, { stage: "heuristics", sessionIds: [] }, "silent");
    log.info(context, "no sessions for this pull request, staying silent");
    return;
  }

  log.info(context, "matched sessions to the pull request");

  try {
    const result = await runCascade(sessions, deepseekProvider(), log);
    await recordAnalysis(payload, result, result.outcome);
  } catch (cause) {
    // Only the last attempt is worth a row: earlier ones are still going to run.
    if (retryDelayMs(attempts) === undefined) {
      const stage = cause instanceof CascadeError ? cause.stage : "heuristics";
      const message = cause instanceof Error ? cause.message : String(cause);
      await recordAnalysis(payload, { stage, sessionIds: [] }, "error", message);
    }
    throw cause;
  }
}

async function handle(job: Job, log: FastifyBaseLogger): Promise<void> {
  if (job.kind !== ANALYZE_PR) throw new Error(`unknown job kind: ${job.kind}`);
  await analyzePr(job.payload as AnalyzePrPayload, job.attempts, log);
}

async function runJob(job: Job, log: FastifyBaseLogger): Promise<void> {
  try {
    await handle(job, log);
    await prisma.job.update({
      where: { id: job.id },
      data: { status: "done", lockedAt: null, lastError: null },
    });
  } catch (cause) {
    const lastError = cause instanceof Error ? cause.message : String(cause);
    const delay = retryDelayMs(job.attempts);
    await prisma.job.update({
      where: { id: job.id },
      data:
        delay === undefined
          ? { status: "failed", lockedAt: null, lastError }
          : {
              status: "pending",
              lockedAt: null,
              lastError,
              runAfter: new Date(Date.now() + delay),
            },
    });
    log.error({ err: cause, jobId: job.id, attempts: job.attempts, retryInMs: delay }, "job failed");
  }
}

/**
 * Polls the queue in this same process and returns a stop function.
 *
 * ponytail: one job per tick caps throughput at roughly 30 a minute. Widen the
 * tick or move to BullMQ + Redis if the queue starts lagging (§5.2).
 */
export function startWorker(log: FastifyBaseLogger): () => void {
  let busy = false;

  const tick = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      await reclaimStale(log);
      const job = await claimJob();
      if (job) await runJob(job, log);
    } catch (cause) {
      log.error({ err: cause }, "queue poll failed");
    } finally {
      busy = false;
    }
  };

  const timer = setInterval(() => void tick(), POLL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
