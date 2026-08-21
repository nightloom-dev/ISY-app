import type { FastifyBaseLogger } from "fastify";
import type { Octokit } from "@octokit/rest";
import { CascadeError, runCascade } from "./cascade.js";
import type { CascadeResult } from "./cascade.js";
import { prisma } from "./db.js";
import type { Prisma } from "./generated/prisma/client.js";
import { installationOctokit, isDiffUnavailable, prCommitShas, prDiff } from "./github.js";
import { deepseekProvider } from "./llm.js";
import { matchSessions } from "./matching.js";
import { clearSticky, findSticky, upsertSticky } from "./publish.js";
import { renderNoSignals, renderReport, renderStarted } from "./report.js";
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
 *
 * Returns the row id: the report link in the comment is built from it (§8).
 */
async function recordAnalysis(
  payload: AnalyzePrPayload,
  result: Pick<CascadeResult, "stage" | "sessionIds"> & Partial<CascadeResult>,
  outcome: "silent" | "published" | "error",
  error?: string,
): Promise<string> {
  const analysis = await prisma.analysis.create({
    data: {
      repoFullName: payload.repoFullName,
      prNumber: payload.prNumber,
      prHeadSha: payload.prHeadSha,
      sessionIds: result.sessionIds,
      stage: result.stage,
      outcome,
      // The whole kept list, not the capped display one: the report page shows
      // the signals the comment left out (§9).
      signals: (result.signalsAll ?? []) as unknown as Prisma.InputJsonValue,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      costUsd: result.costUsd,
      durationMs: result.durationMs,
      error,
    },
    select: { id: true },
  });
  return analysis.id;
}

/**
 * Records the run and brings the sticky comment in line with it (§6.4): the
 * report when the gate published, the "no signals left" text when a comment
 * already exists and the signals are gone, nothing in GitHub otherwise.
 *
 * `existing` is the sticky id already resolved by the caller (often after posting
 * the in-progress body), so this path does not list the pull request again.
 * `hadPriorFindings` is captured before the started body overwrites `emptied`.
 */
async function settle(
  octokit: Octokit,
  payload: AnalyzePrPayload,
  result: Pick<CascadeResult, "stage" | "sessionIds"> & Partial<CascadeResult>,
  existing: number | undefined,
  hadPriorFindings: boolean,
  log: FastifyBaseLogger,
  context: Record<string, unknown>,
): Promise<void> {
  const publish = result.publish === true;

  // The row comes before every GitHub call: the report link is built from its id
  // (§8), and a listing that fails on a rate limit must not throw away the record
  // of a run that already paid for both LLM stages.
  // Emptying a comment is not a publication: the outcome follows the gate, so
  // `published` keeps meaning "these signals reached the pull request" (§5.1).
  //
  // ponytail: a publication that fails after this leaves a row claiming
  // `published` and the retry adds a second one. Cheaper than holding a
  // transaction open across a GitHub call; revisit if the rows get noisy.
  const analysisId = await recordAnalysis(payload, result, publish ? "published" : "silent");

  const summary = {
    sessionCount: result.sessionIds.length,
    stage: result.stage,
    analysisId,
  };

  let commentId: number | undefined;
  if (publish) {
    commentId = await upsertSticky(
      octokit,
      payload.repoFullName,
      payload.prNumber,
      existing,
      renderReport({ signals: result.signals ?? [], ...summary }),
    );
  } else if (summary.sessionCount > 0) {
    // Replaces the in-progress body posted before the cascade. clearSticky would
    // skip that write (started is marked emptied), so this path always upserts.
    commentId = await upsertSticky(
      octokit,
      payload.repoFullName,
      payload.prNumber,
      existing,
      renderNoSignals({ ...summary, hadSignals: hadPriorFindings }),
      true,
    );
  } else if (existing !== undefined) {
    // No sessions: retire prior findings, or skip if the comment is already empty.
    commentId = await clearSticky(
      octokit,
      payload.repoFullName,
      payload.prNumber,
      existing,
      renderNoSignals({ ...summary, hadSignals: true }),
    );
  } else {
    // No sessions and no comment to retire: complete silence (§6.3).
    return;
  }

  log.info(
    { ...context, analysisId, commentId, signals: result.signals?.length ?? 0 },
    publish
      ? "published the report comment"
      : summary.sessionCount > 0
        ? "published the run summary comment"
        : "cleared the existing report comment",
  );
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
    // Silent, but not inert: a force-push that leaves the PR with no matching
    // session still has to retire the findings of the run that had one (§6.4).
    const existing = await findSticky(octokit, payload.repoFullName, payload.prNumber);
    await settle(
      octokit,
      payload,
      { stage: "heuristics", sessionIds: [] },
      existing,
      false,
      log,
      context,
    );
    log.info(context, "no sessions for this pull request, staying silent");
    return;
  }

  log.info(context, "matched sessions to the pull request");

  // Sticky goes up before the cascade so the PR shows work in flight. emptied:
  // no findings yet. settle overwrites it when the cascade returns.
  // hadPriorFindings is read first: the started upsert sets emptied and would
  // erase whether the previous body still carried a report.
  // ponytail: intermediate retries keep "in progress" until the next tick;
  // the final attempt overwrites it to a neutral no-signals body (see catch).
  const existing = await findSticky(octokit, payload.repoFullName, payload.prNumber);
  const prior = await prisma.prComment.findUnique({
    where: {
      repoFullName_prNumber: {
        repoFullName: payload.repoFullName,
        prNumber: payload.prNumber,
      },
    },
    select: { emptied: true },
  });
  const hadPriorFindings = prior != null ? prior.emptied === false : existing !== undefined;
  const stickyId = await upsertSticky(
    octokit,
    payload.repoFullName,
    payload.prNumber,
    existing,
    renderStarted(sessions.length),
    true,
  );
  log.info({ ...context, commentId: stickyId }, "posted the analysis-started comment");

  // Called by the cascade only if stage 2 actually runs, so a pull request that
  // goes silent earlier never spends a GitHub call on a diff nobody reads.
  const fetchDiff = async (): Promise<{ text: string; truncated: boolean }> => {
    try {
      return await prDiff(octokit, payload.repoFullName, payload.prNumber);
    } catch (cause) {
      // An oversized or unborn diff is not worth retrying: stage 2 works without
      // it, it just cannot tell whether an edit survived into the PR (§7.4).
      if (!isDiffUnavailable(cause)) throw cause;
      log.warn({ err: cause, ...context }, "pull request diff unavailable, stage 2 runs without it");
      return { text: "", truncated: true };
    }
  };

  try {
    const result = await runCascade(sessions, deepseekProvider(), log, fetchDiff);

    await settle(octokit, payload, result, stickyId, hadPriorFindings, log, context);
  } catch (cause) {
    // Only the last attempt is worth a row: earlier ones are still going to run.
    // ponytail: overwrite the in-progress body on the last attempt — leaving
    // "Analysis in progress" stuck is worse than a neutral no-signals wording.
    if (retryDelayMs(attempts) === undefined) {
      const stage = cause instanceof CascadeError ? cause.stage : "heuristics";
      const message = cause instanceof Error ? cause.message : String(cause);
      const analysisId = await recordAnalysis(payload, { stage, sessionIds: [] }, "error", message);
      try {
        await upsertSticky(
          octokit,
          payload.repoFullName,
          payload.prNumber,
          stickyId,
          renderNoSignals({ sessionCount: sessions.length, stage, analysisId, hadSignals: hadPriorFindings }),
          true,
        );
      } catch (err) {
        log.warn({ err, ...context }, "failed to overwrite in-progress comment after final error");
      }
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
