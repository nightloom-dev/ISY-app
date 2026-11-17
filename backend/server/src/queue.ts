import { setTimeout as sleep } from "node:timers/promises";
import type { FastifyBaseLogger } from "fastify";
import type { Octokit } from "@octokit/rest";
import { OUTPUT_TOKEN_WEIGHT, affordableParts, analysesFor } from "./account.js";
import { CascadeError, prCandidateDigest, runCascade, sessionDigests } from "./cascade.js";
import type { CascadeResult, CascadeStage, SessionDigest } from "./cascade.js";
import { collectContext } from "./context.js";
import { prisma } from "./db.js";
import { loadReportView } from "./routes/reports.js";
import type { Prisma, Session } from "./generated/prisma/client.js";
import type { Candidate } from "isy/types";
import {
  deepMaxDiffChars,
  fetchRepoConfig,
  installationOctokit,
  isCollaborator,
  isDiffUnavailable,
  prCommitShas,
  prForkAuthor,
  prDiff,
  repoInstallationId,
  splitRepo,
} from "./github.js";
import { checkQuota, spendCredit } from "./billing.js";
import {
  MAX_OUTPUT_TOKENS,
  gatewayProvider,
  isPermanentLlmFailure,
  llmTimeoutMs,
  loggingProvider,
} from "./llm.js";
import type { LlmProvider } from "./llm.js";
import { authoredBy, matchSessions, withRepoAccess } from "./matching.js";
import { clearSticky, findSticky, upsertSticky } from "./publish.js";
import { isStarted, renderFailed, renderNoSignals, renderReport, renderStarted } from "./report.js";
import {
  candidateAllowed,
  combineUserSettings,
  matchBudget,
  narrow,
  parseUserSettings,
} from "./repo-config.js";
import type { UserSettings } from "./repo-config.js";
import { deepMaxChars, deepMaxPasses } from "./stage2.js";
import type { Signal } from "./stage2.js";
import { randomId } from "./tokens.js";
import { analyzePrJob } from "./webhooks.js";
import type { AnalyzePrPayload } from "./webhooks.js";

const ANALYZE_PR = "analyze_pr";
/** Backoff between retries, in order. Running out of entries fails the job. */
const RETRY_DELAYS_MS = [1, 5, 25].map((minutes) => minutes * 60_000);
const STALE_LOCK_MS = 15 * 60_000;
const POLL_MS = 2000;

/**
 * Codes that mean the connection went away rather than the query being wrong:
 * Postgres restarting on the other side, a socket dropped mid-flight. Prisma
 * hands the pg driver's own code straight through the adapter, so the driver
 * spellings sit here beside Prisma's.
 */
const CONNECTION_LOST = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "ENOTFOUND",
  "P1001",
  "P1002",
  "P1017",
  // Postgres SQLSTATEs for a server that went away under a live query: shut
  // down by an administrator, shut down by a crash, and not yet accepting
  // connections again. The 08 family is the same event seen from the socket.
  "57P01",
  "57P02",
  "57P03",
  "08001",
  "08003",
  "08004",
  "08006",
]);

const FINISH_RETRIES = 3;
const FINISH_RETRY_MS = 5_000;

/**
 * Prisma 7's driver adapter does not hand the driver's code out at the top
 * level, which is what this used to read and why it never fired on the failure
 * it was written for. A socket killed mid-query arrives as `P2039` with the
 * real SQLSTATE buried in `meta.driverAdapterError.cause`, and the pool's own
 * "Connection terminated unexpectedly" arrives as a bare Error with no code at
 * all. Both are read here; the message is the last resort, because it is the
 * only thing that shape carries.
 */
export function isConnectionLoss(cause: unknown): boolean {
  const error = cause as
    | {
        code?: unknown;
        message?: unknown;
        meta?: { driverAdapterError?: { cause?: { code?: unknown } } };
      }
    | null;

  for (const code of [error?.code, error?.meta?.driverAdapterError?.cause?.code]) {
    if (typeof code === "string" && CONNECTION_LOST.has(code)) return true;
  }

  return typeof error?.message === "string" && /connection terminated/i.test(error.message);
}

/**
 * For the one write in a tick that cannot wait for the next one. A job that
 * finishes but fails to record it stays `running`, and `reclaimStale` hands it
 * back fifteen minutes later to a cascade that has already paid for both LLM
 * stages — 0.39 USD on the run that prompted this, with the analysis row from
 * the first run already on disk, so the repeat bought nothing.
 *
 * Only a lost connection is repeated, because it is the only failure here that
 * fixes itself; anything else throws to the caller as before. The stale reclaim
 * stays the net under both.
 *
 * ponytail: three tries, fixed wait, no jitter — one worker, one row. Add
 * backoff if a second instance ever contends for these.
 */
export async function withConnectionRetry<T>(
  operation: () => Promise<T>,
  waitMs: number = FINISH_RETRY_MS,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (cause) {
      if (attempt >= FINISH_RETRIES || !isConnectionLoss(cause)) throw cause;
      await sleep(waitMs);
    }
  }
}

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
 * Whether the run that just failed was this job's last: the backoff table is
 * spent, or the failure is one no repeat can fix (`isPermanentLlmFailure`).
 *
 * Both places that ask have to agree. The queue reads it to stop retrying, and
 * `analyzePr` reads it to decide whether this is the moment to record the error
 * and take down the "analysis in progress" comment — if only one of them
 * shortened the run, a rejected key would leave that comment standing.
 */
export function isFinalAttempt(cause: unknown, attempts: number): boolean {
  return (
    (!isGitHubFailure(cause) && isPermanentLlmFailure(cause)) || retryDelayMs(attempts) === undefined
  );
}

/**
 * Octokit's errors carry a status too, and GitHub answers a secondary rate limit
 * with 403 — the one case the backoff exists for, which the gateway's list of
 * final statuses would end on the first attempt. The whole chain is looked at,
 * since a diff fetched mid-cascade arrives wrapped in a `CascadeError`.
 */
function isGitHubFailure(cause: unknown): boolean {
  for (let err: unknown = cause; err instanceof Error; err = err.cause) {
    if (err.name === "HttpError") return true;
  }
  return false;
}

/**
 * Queues an analysis of a PR. A pending job for the same PR is updated in place
 * instead of duplicated, so a burst of pushes costs one analysis.
 *
 * ponytail: two webhooks landing at the same millisecond can both miss the
 * pending row and queue twice — the worker would just analyse the PR twice.
 * Add a partial unique index on the payload if that ever shows up in the logs.
 */
export async function enqueueAnalyzePr(payload: AnalyzePrPayload): Promise<string> {
  // Every path that queues an analysis leaves the same trail, so `enqueueForSession`
  // has something to replay whichever way round the webhook and the upload arrived.
  await prisma.prState.upsert({
    where: {
      repoFullName_prNumber: { repoFullName: payload.repoFullName, prNumber: payload.prNumber },
    },
    create: {
      repoFullName: payload.repoFullName,
      prNumber: payload.prNumber,
      // Only an open pull request produces an analysed action, so this is
      // a fact about the event rather than a guess.
      state: "open",
      branch: payload.branch,
      analyzePayload: { ...payload },
    },
    update: { state: "open", branch: payload.branch, analyzePayload: { ...payload } },
  });

  const pending = await prisma.job.findFirst({
    where: {
      kind: ANALYZE_PR,
      status: "pending",
      AND: [
        { payload: { path: ["repoFullName"], equals: payload.repoFullName } },
        { payload: { path: ["prNumber"], equals: payload.prNumber } },
      ],
    },
    select: { id: true, payload: true },
  });

  if (pending) {
    // A pending row may be a run waiting out its backoff. A new head is new work:
    // it must neither wait for that backoff nor inherit the attempts it spent.
    // The same head keeps both, or every upload would retry a failing gateway.
    const newHead = (pending.payload as AnalyzePrPayload | null)?.prHeadSha !== payload.prHeadSha;
    await prisma.job.update({
      where: { id: pending.id },
      data: newHead
        ? { payload: { ...payload }, attempts: 0, runAfter: new Date(), lastError: null }
        : { payload: { ...payload } },
    });
    return pending.id;
  }

  const job = await prisma.job.create({ data: { kind: ANALYZE_PR, payload: { ...payload } } });
  return job.id;
}

/**
 * The analyses a freshly uploaded session unblocks.
 *
 * The webhook is only one end of the race. A pull request opened before its
 * session arrived ran the cascade against nothing, stayed silent by design, and
 * nothing ever revisited it — a `synchronize` on a later push was the only way
 * back, and a pull request opened after the last commit never gets one. So the
 * upload is the second trigger, and the two may arrive in either order.
 *
 * Re-running is cheap on purpose: an unchanged stage 0 digest settles as
 * `reused` without a single model call, and a pull request with no candidates
 * settles without reading a transcript.
 */
export async function enqueueForSession(session: {
  userId: string;
  repoFullName: string;
  branch: string;
}): Promise<string[]> {
  const rows = await prisma.prState.findMany({
    where: {
      repoFullName: { equals: session.repoFullName, mode: "insensitive" },
      branch: session.branch,
      state: "open",
    },
  });
  // Null on a row a close event created on its own: there is no payload to
  // replay, and a closed pull request is not waiting for one.
  const payloads =
    rows.length > 0
      ? rows.flatMap((row) => {
          const payload = row.analyzePayload as AnalyzePrPayload | null;
          return payload ? [payload] : [];
        })
      : await openPrPayloads(session.repoFullName, session.branch);
  if (payloads.length === 0 || !(await mayQueue(session.userId, payloads[0]))) return [];

  const jobIds: string[] = [];
  for (const payload of payloads) jobIds.push(await enqueueAnalyzePr(payload));
  return jobIds;
}

/**
 * The open pull requests on a branch GitHub has told us nothing about: opened
 * before the App was installed, and not pushed to since. Without this a session
 * left on disk from before ISY (`isy upload --all --since`) reaches no pull
 * request until its next push. Only the base repository's own branches: the
 * `head` filter names its owner, so a fork's pull request is never found here.
 *
 * ponytail: asked at every upload on a branch with no pull request yet, two
 * GitHub calls each, under the 60 uploads an hour a key may make. Remember the
 * empty answer per branch if the installation's budget ever runs short.
 */
async function openPrPayloads(repoFullName: string, branch: string): Promise<AnalyzePrPayload[]> {
  try {
    const installationId = await repoInstallationId(repoFullName);
    if (installationId === undefined) return [];
    const octokit = await installationOctokit(installationId);
    const [owner, repo] = splitRepo(repoFullName);
    const { data } = await octokit.rest.pulls.list({ owner, repo, state: "open", head: `${owner}:${branch}`, per_page: 10 });
    return payloadsFromPulls(data, repoFullName, installationId);
  } catch {
    // GitHub not answering costs this upload its early run, nothing more: the
    // next push queues one the usual way.
    return [];
  }
}

/** What a webhook would have queued for each of these pull requests: drafts stay silent. */
export function payloadsFromPulls(
  pulls: readonly unknown[],
  repoFullName: string,
  installationId: number,
): AnalyzePrPayload[] {
  return pulls.flatMap((pull) => {
    const number = (pull as { number?: unknown }).number;
    const payload = analyzePrJob({
      action: "opened",
      number,
      pull_request: pull,
      repository: { full_name: repoFullName },
      installation: { id: installationId },
    });
    return payload ? [payload] : [];
  });
}

/**
 * Whether an upload may queue runs on this repository's pull requests. The run
 * would drop a stranger's session anyway (`matching.ts:withRepoAccess`), but
 * queueing it first would let anyone who knows a repository's name spend its
 * installation's GitHub budget one upload at a time. Only a clear "no" stops it:
 * GitHub not answering queues as before, and the run asks again.
 */
async function mayQueue(userId: string, payload: AnalyzePrPayload): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { githubLogin: true },
  });
  if (!user) return false;
  try {
    const octokit = await installationOctokit(payload.installationId);
    return await isCollaborator(octokit, payload.repoFullName, user.githubLogin);
  } catch {
    return true;
  }
}

/** Takes one due job, skipping rows another worker is already holding. */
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

const WORKER_DIED = "the worker stopped mid-run with no attempts left";

/**
 * Returns jobs whose worker died mid-run to the queue. One whose retries are
 * spent fails instead: a job that kills the process every time it runs would
 * otherwise take it down again every fifteen minutes, for good. Its last run
 * never reached the catch in `analyzePr`, so that part is done here
 * (`closeAbandoned`). `octokitFor` is a parameter for the tests.
 */
export async function reclaimStale(
  log: FastifyBaseLogger,
  octokitFor: (installationId: number) => Promise<Octokit> = installationOctokit,
): Promise<void> {
  const stale = { status: "running", lockedAt: { lt: new Date(Date.now() - STALE_LOCK_MS) } };
  const spent = await prisma.job.updateManyAndReturn({
    where: { ...stale, attempts: { gt: RETRY_DELAYS_MS.length } },
    data: { status: "failed", lockedAt: null, lastError: WORKER_DIED },
    select: { payload: true },
  });
  if (spent.length > 0) log.error({ count: spent.length }, "failed stale jobs with no attempts left");
  for (const job of spent) await closeAbandoned(job.payload as unknown as AnalyzePrPayload, octokitFor, log);
  const { count } = await prisma.job.updateMany({
    where: stale,
    data: { status: "pending", lockedAt: null },
  });
  if (count > 0) log.warn({ count }, "returned stale running jobs to the queue");
}

/**
 * What the final attempt's catch writes, for a run whose worker died: an error
 * row, and the failure body over a comment that would otherwise say "in
 * progress" for good. Only that body is overwritten. One carrying findings was
 * never touched by the run that died and still reports a revision that was
 * analysed; a clean verdict is emptied too, but a newer run wrote it after the
 * dead one's "in progress", so it is read from GitHub before it is replaced.
 */
async function closeAbandoned(
  payload: AnalyzePrPayload,
  octokitFor: (installationId: number) => Promise<Octokit>,
  log: FastifyBaseLogger,
): Promise<void> {
  try {
    const analysisId = await recordAnalysis(payload, { stage: "heuristics", sessionIds: [] }, "error", WORKER_DIED);
    const known = await prisma.prComment.findUnique({
      where: { repoFullName_prNumber: { repoFullName: payload.repoFullName, prNumber: payload.prNumber } },
      select: { commentId: true, emptied: true },
    });
    if (!known?.emptied) return;
    const octokit = await octokitFor(payload.installationId);
    const [owner, repo] = splitRepo(payload.repoFullName);
    const { data } = await octokit.rest.issues.getComment({ owner, repo, comment_id: Number(known.commentId) });
    if (!isStarted(data.body ?? "")) return;
    await upsertSticky(
      octokit,
      payload.repoFullName,
      payload.prNumber,
      Number(known.commentId),
      renderFailed({ analysisId }),
      true,
    );
  } catch (err) {
    log.warn(
      { err, repo: payload.repoFullName, prNumber: payload.prNumber },
      "failed to close the comment of a run whose worker died",
    );
  }
}

/**
 * Every run of the cascade leaves one row, whatever it decided. A PR
 * nobody has a session for leaves a trace in the database and nothing in
 * GitHub — silence is the product decision, not an error.
 *
 * Returns the row id: the report link in the comment is built from it.
 */
async function recordAnalysis(
  payload: AnalyzePrPayload,
  result: Pick<CascadeResult, "stage" | "sessionIds"> &
    Partial<CascadeResult> & { candidateHash?: string },
  outcome: "silent" | "published" | "error" | "reused" | "over_limit",
  error?: string,
): Promise<string> {
  const analysis = await prisma.analysis.create({
    data: {
      // The report link is the only key to this row, so the id has to be random
      // rather than the schema's `cuid()` (`tokens.ts:randomId`).
      id: randomId(),
      repoFullName: payload.repoFullName,
      prNumber: payload.prNumber,
      prHeadSha: payload.prHeadSha,
      prTitle: payload.prTitle || null,
      prBranch: payload.branch,
      sessionIds: result.sessionIds,
      candidateHash: result.candidateHash,
      stage: result.stage,
      outcome,
      // The whole kept list, not the capped display one: the report page shows
      // the signals the comment left out.
      signals: (result.signalsAll ?? []) as unknown as Prisma.InputJsonValue,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      costUsd: result.costUsd,
      durationMs: result.durationMs,
      // By how much the run read and wrote, not by run (`account.ts:analysesFor`).
      // Only rows that called the model are ever summed.
      charged: analysesFor(result.tokensIn ?? 0, result.tokensOut ?? 0),
      error,
    },
    select: { id: true },
  });
  return analysis.id;
}

/**
 * Records the run and brings the sticky comment in line with it: the report
 * when the gate published, the "no signals left" text when a comment
 * already exists and the signals are gone, nothing in GitHub otherwise.
 *
 * `existing` is the sticky id already resolved by the caller (often after posting
 * the in-progress body), so this path does not list the pull request again.
 * `hadPriorFindings` is captured before the started body overwrites `emptied`.
 */
async function settle(
  octokit: Octokit,
  payload: AnalyzePrPayload,
  result: Pick<CascadeResult, "stage" | "sessionIds"> &
    Partial<CascadeResult> & { candidateHash?: string; switchedOff?: boolean },
  existing: number | undefined,
  hadPriorFindings: boolean,
  log: FastifyBaseLogger,
  context: Record<string, unknown>,
  /** This run's in-progress body is up, and only this write takes it down. */
  started = false,
): Promise<string> {
  const publish = result.publish === true;

  // The row comes before every GitHub call: the report link is built from its id
  //, and a listing that fails on a rate limit must not throw away the record
  // of a run that already paid for both LLM stages.
  // Emptying a comment is not a publication: the outcome follows the gate, so
  // `published` keeps meaning "these signals reached the pull request".
  //
  // ponytail: a publication that fails after this leaves a row claiming
  // `published` and the retry adds a second one. Cheaper than holding a
  // transaction open across a GitHub call; revisit if the rows get noisy.
  const analysisId = await recordAnalysis(payload, result, publish ? "published" : "silent");

  const summary = {
    sessionCount: result.sessionIds.length,
    analysisId,
  };

  let commentId: number | undefined;
  try {
    if (publish) {
      commentId = await upsertSticky(
        octokit,
        payload.repoFullName,
        payload.prNumber,
        existing,
        renderReport({
          signals: result.signals ?? [],
          ...summary,
          repoFullName: payload.repoFullName,
          prNumber: payload.prNumber,
          prHeadSha: payload.prHeadSha,
        }),
      );
    } else if (summary.sessionCount > 0 || started) {
      // Replaces the in-progress body posted before the cascade. clearSticky would
      // skip that write (started is marked emptied), so this path always upserts.
      commentId = await upsertSticky(
        octokit,
        payload.repoFullName,
        payload.prNumber,
        existing,
        renderNoSignals({ ...summary, hadSignals: hadPriorFindings, switchedOff: result.switchedOff }),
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
      // No sessions and no comment to retire: complete silence.
      return analysisId;
    }
  } catch (cause) {
    // The verdict never reached the comment. Left as it was, the retry would
    // reuse it, write nothing, and the in-progress body would stay up for good.
    // The row stays — it is what the run cost — but no longer counts as settled.
    await prisma.analysis.update({
      where: { id: analysisId },
      data: { outcome: "error", error: cause instanceof Error ? cause.message : String(cause) },
    });
    throw cause;
  }

  log.info(
    { ...context, analysisId, commentId, signals: result.signals?.length ?? 0 },
    publish
      ? "published the report comment"
      : summary.sessionCount > 0
        ? "published the run summary comment"
        : "cleared the existing report comment",
  );
  return analysisId;
}

/**
 * The verdict of the last successful run for this pull request, when nothing
 * has happened since that could change it — otherwise undefined, and the
 * cascade runs as usual.
 *
 * This is the whole point of storing stage 0 (`backfillDigests`): re-uploads of
 * a growing session, a sweep and a repeated webhook used to be full analyses of
 * the same transcripts at the same commit. The commit is part of the key because
 * stage 2 reads the diff: a session analysed before its work was committed would
 * otherwise keep a verdict about a diff without that work, and a pull request
 * with no signals would never be read again, whatever was pushed into it.
 * Every push with new code is a new run; `runsPerPr` caps what that costs.
 */
export async function reusableAnalysis(
  payload: AnalyzePrPayload,
  sessions: readonly { candidateHash: string | null }[],
): Promise<{ id: string; candidateHash: string; signals: Signal[] } | undefined> {
  const digests = sessions.map((session) => session.candidateHash);
  // A session whose stage 0 could not run — its transcript was unreadable —
  // cannot say whether anything changed.
  if (digests.some((digest) => digest === null)) return undefined;

  const candidateHash = prCandidateDigest(digests as string[]);

  const last = await prisma.analysis.findFirst({
    where: {
      repoFullName: payload.repoFullName,
      prNumber: payload.prNumber,
      prHeadSha: payload.prHeadSha,
      // An errored run computed nothing worth reusing.
      outcome: { in: ["published", "silent"] },
      candidateHash,
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, signals: true },
  });
  if (!last) return undefined;

  return { id: last.id, candidateHash, signals: (last.signals ?? []) as unknown as Signal[] };
}

/**
 * Did the comment already on this pull request carry findings? Read before any
 * write, because posting the in-progress body sets `emptied` and erases it.
 */
async function hadFindings(
  payload: AnalyzePrPayload,
  existing: number | undefined,
): Promise<boolean> {
  const prior = await prisma.prComment.findUnique({
    where: {
      repoFullName_prNumber: { repoFullName: payload.repoFullName, prNumber: payload.prNumber },
    },
    select: { emptied: true },
  });
  return prior != null ? prior.emptied === false : existing !== undefined;
}

/**
 * Stores stage 0 against the sessions it was computed from, so the next push
 * can tell whether anything moved without opening a transcript.
 *
 * Guarded by the version each digest was computed from: an upload can land
 * while the cascade runs, and its own analysis will produce the right answer.
 */
async function storeDigests(digests: readonly SessionDigest[]): Promise<void> {
  for (const digest of digests) {
    await prisma.session.updateMany({
      where: { id: digest.id, contentHash: digest.contentHash },
      data: {
        candidateHash: digest.candidateHash,
        candidates: digest.candidates as unknown as Prisma.InputJsonValue,
        hasFileEdits: digest.hasFileEdits,
      },
    });
  }
}

/**
 * Stage 0 for the matched sessions that have none, stored and written onto the
 * rows in place.
 *
 * Stage 0 used to be stored only by a run, and every upload clears it — while
 * the client uploads on every commit. Nearly every push therefore arrived with
 * a session whose digest was gone, the reuse check could never match, and each
 * push paid for a full analysis of work already analysed. Stage 0 is local and
 * deterministic, so the run computes it up front instead.
 *
 * ponytail: a pull request that is not reused parses these transcripts twice,
 * here and in runCascade; hand the parsed sessions over if job times show it.
 */
export async function backfillDigests(sessions: Session[], log: FastifyBaseLogger): Promise<void> {
  const stale = sessions.filter((session) => session.candidateHash === null);
  if (stale.length === 0) return;

  const digests = await sessionDigests(stale, log);
  await storeDigests(digests);
  for (const digest of digests) {
    const row = sessions.find((session) => session.id === digest.id);
    if (!row) continue;
    row.candidateHash = digest.candidateHash;
    row.candidates = digest.candidates as unknown as Prisma.JsonValue;
    row.hasFileEdits = digest.hasFileEdits;
  }
}

/**
 * The settings of everyone whose sessions feed this pull request, combined.
 * The comment is shared, so the combination leans permissive: see
 * `combineUserSettings`. One developer's branch is the common case and then
 * this is simply their own settings.
 */
async function settingsOf(
  sessions: readonly { userId: string }[],
  log: FastifyBaseLogger,
): Promise<UserSettings> {
  const ids = [...new Set(sessions.map((session) => session.userId))];
  const rows = await prisma.user.findMany({ where: { id: { in: ids } }, select: { settings: true } });
  return combineUserSettings(rows.map((row) => parseUserSettings(row.settings, log)));
}

/**
 * Returns the analysis a run with matched sessions settled, whose report the
 * comment now links: the worker builds it next (`runJob`).
 */
export async function analyzePr(
  payload: AnalyzePrPayload,
  attempts: number,
  log: FastifyBaseLogger,
  // What a test stands in for, like `reclaimStale`'s parameter.
  octokitFor: (installationId: number) => Promise<Octokit> = installationOctokit,
  llm: LlmProvider = gatewayProvider(),
): Promise<string | undefined> {
  const octokit = await octokitFor(payload.installationId);
  const commitShas = await prCommitShas(octokit, payload.repoFullName, payload.prNumber);

  // Before anything reads them: every row below records these ids, and a
  // recorded id puts the repository's runs on its author's meter (`auth.ts:reposOf`).
  // A payload stored before forks were told apart is still replayed by uploads
  // (`enqueueForSession`) until the pull request's next event refreshes it.
  const forkAuthor =
    payload.forkAuthor === undefined
      ? await prForkAuthor(octokit, payload.repoFullName, payload.prNumber)
      : payload.forkAuthor;
  const matchAndAdmit = async () => {
    const match = await matchSessions({
      repoFullName: payload.repoFullName,
      branch: payload.branch,
      prCreatedAt: new Date(payload.prCreatedAt),
      commitShas,
    });
    const matched = forkAuthor === null ? match.sessions : await authoredBy(forkAuthor, match.sessions);
    const allowed = await withRepoAccess(octokit, payload.repoFullName, matched);
    // Matching lets through a session stage 0 has not answered for yet. Answered
    // here, before anything below counts it, takes its author's settings or plan,
    // or records its id: one that edited nothing leaves on this run, as it does on
    // every later one.
    await backfillDigests(allowed, log);
    return { match, matched, allowed, sessions: allowed.filter((session) => session.hasFileEdits !== false) };
  };

  let admitted = await matchAndAdmit();
  // A SHA hit shuts the branch fallback out, and one that just proved to have edited
  // nothing is stored as that now: asked again, matching falls through as a later
  // run would, and the session that did the work is not lost to one that only read.
  if (admitted.match.matchedBy === "sha" && admitted.sessions.length === 0 && admitted.allowed.length > 0) {
    admitted = await matchAndAdmit();
  }
  const { match, matched, allowed, sessions } = admitted;
  const matchedBy = match.matchedBy;

  const context = {
    repo: payload.repoFullName,
    prNumber: payload.prNumber,
    commits: commitShas.length,
    sessions: sessions.length,
    matchedBy,
  };

  if (matched.length < match.sessions.length) {
    log.info(
      { ...context, dropped: match.sessions.length - matched.length },
      "dropped sessions a fork's author did not write",
    );
  }
  if (allowed.length < matched.length) {
    log.warn(
      { ...context, dropped: matched.length - allowed.length },
      "dropped sessions whose authors do not work on this repository",
    );
  }

  if (sessions.length === 0) {
    // Silent, but not inert: a force-push that leaves the PR with no matching
    // session still has to retire the findings of the run that had one.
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

  // Read from the branch under review, so a pull request changes the settings it
  // is itself judged by. `disabled` stops here: no cascade, no comment,
  // and an existing one is left alone — deleting it would break the links in
  // the timeline.
  const config = narrow(
    await fetchRepoConfig(octokit, payload.repoFullName, payload.prHeadSha, log),
    await settingsOf(sessions, log),
  );
  if (config.disabled) {
    log.info(context, "ISY is switched off for this pull request by config");
    return;
  }

  // Recorded on whatever this run produces, so a later push can compare against
  // it. Only when every session has one: a partial digest would claim an
  // identity a later run could match by accident.
  const candidateHash = sessions.every((session) => session.candidateHash !== null)
    ? prCandidateDigest(sessions.map((session) => session.candidateHash as string))
    : undefined;

  if (candidateHash === undefined) {
    log.info(context, "a matched transcript could not be read, analysing in full");
  }

  // Stage 0 already answered this when each session arrived, so a pull request
  // with nothing to reason about settles without reading a single transcript.
  // Against the repository's settings, not the raw stage 0 output: a pull
  // request whose only candidates are in a switched-off category has nothing to
  // analyse, and must not spend a comment saying so.
  const budget = matchBudget();
  const noCandidates = sessions.every(
    (session) =>
      Array.isArray(session.candidates) &&
      (session.candidates as unknown as Candidate[]).every(
        (candidate) => !candidateAllowed(candidate, config, budget),
      ),
  );
  if (noCandidates) {
    const existing = await findSticky(octokit, payload.repoFullName, payload.prNumber);
    const analysisId = await settle(
      octokit,
      payload,
      {
        stage: "heuristics",
        sessionIds: sessions.map((session) => session.id),
        candidateHash,
        // Something was found, and only the settings kept it out.
        switchedOff: sessions.some(
          (session) => Array.isArray(session.candidates) && session.candidates.length > 0,
        ),
      },
      existing,
      await hadFindings(payload, existing),
      log,
      context,
    );
    log.info(context, "stage 0 found no candidates in any matched session, staying silent");
    return analysisId;
  }

  const reusable = await reusableAnalysis(payload, sessions);
  if (reusable) {
    // The comment already holds this verdict, so there is nothing to write to
    // GitHub. The row is what keeps a webhook that did nothing distinguishable
    // from a webhook that was dropped.
    await recordAnalysis(
      payload,
      {
        stage: "heuristics",
        sessionIds: sessions.map((session) => session.id),
        candidateHash: reusable.candidateHash,
        signalsAll: reusable.signals,
      },
      "reused",
    );
    log.info({ ...context, reusedFrom: reusable.id }, "heuristics unchanged, reused the last verdict");
    return;
  }

  // The last gate before anything costs money, and deliberately after the two
  // free exits above: a pull request stage 0 found nothing in, and one whose
  // verdict is being reused, spend nothing and must not spend quota either.
  //
  // Nothing is written to GitHub. A comment saying an account is out of runs
  // would be published on someone else's pull request, to readers who cannot
  // act on it; the row is what the account and history screens read.
  const quota = await checkQuota(
    sessions.map((session) => session.userId),
    payload.repoFullName,
    payload.prNumber,
  );
  if (!quota.allowed) {
    await recordAnalysis(
      payload,
      { stage: "heuristics", sessionIds: sessions.map((session) => session.id), candidateHash },
      "over_limit",
    );
    log.warn({ ...context, tier: quota.tier, block: quota.block }, "plan limit reached, not analysing");
    return;
  }

  // Sticky goes up before the cascade so the PR shows work in flight. emptied:
  // no findings yet. settle overwrites it when the cascade returns.
  // hadPriorFindings is read first: the started upsert sets emptied and would
  // erase whether the previous body still carried a report.
  // ponytail: intermediate retries keep "in progress" until the next tick;
  // the final attempt overwrites it with a failure body (see catch, or
  // `closeAbandoned` when the worker died on it).
  const existing = await findSticky(octokit, payload.repoFullName, payload.prNumber);
  const hadPriorFindings = await hadFindings(payload, existing);
  const stickyId = await upsertSticky(
    octokit,
    payload.repoFullName,
    payload.prNumber,
    existing,
    renderStarted(sessions.length),
    true,
  );
  log.info({ ...context, commentId: stickyId }, "posted the analysis-started comment");

  // The row names what the comment counts, so the report it links to lists the
  // same sessions. The in-progress body is overwritten so it does not hang
  // forever, and with a failure wording, not the clean one: this run found nothing
  // because it read nothing. For the same reason no plan pays for the row
  // (`billing.ts:PAID`).
  const closeFailed = async (stage: CascadeStage, message: string): Promise<void> => {
    const analysisId = await recordAnalysis(
      payload,
      { stage, sessionIds: sessions.map((session) => session.id), candidateHash },
      "error",
      message,
    );
    try {
      await upsertSticky(
        octokit,
        payload.repoFullName,
        payload.prNumber,
        stickyId,
        renderFailed({ sessionCount: sessions.length, analysisId }),
        true,
      );
    } catch (err) {
      log.warn({ err, ...context }, "failed to overwrite in-progress comment after final error");
    }
  };

  // Called by the cascade only if stage 2 actually runs, so a pull request that
  // goes silent earlier never spends a GitHub call on a diff nobody reads.
  const fetchDiff = async (): Promise<{ text: string; truncated: boolean }> => {
    try {
      return await prDiff(octokit, payload.repoFullName, payload.prNumber);
    } catch (cause) {
      // An oversized or unborn diff is not worth retrying: stage 2 works without
      // it, it just cannot tell whether an edit survived into the PR.
      if (!isDiffUnavailable(cause)) throw cause;
      log.warn({ err: cause, ...context }, "pull request diff unavailable, stage 2 runs without it");
      return { text: "", truncated: true };
    }
  };

  try {
    const provider = loggingProvider(llm, {
      repoFullName: payload.repoFullName,
      prNumber: payload.prNumber,
      prHeadSha: payload.prHeadSha,
      attempt: attempts,
      log,
    });
    const result = await runCascade(
      sessions,
      provider,
      log,
      fetchDiff,
      config,
      (diff, parsed) => collectContext(octokit, payload.repoFullName, diff, parsed, log),
      {
        // Never more parts than the payer can pay for, each taken at its ceiling:
        // a full request of transcripts and the diff at its cap, at 3.65
        // characters a token (the largest production request, 950k characters
        // in 260k tokens), and the longest answer the call may write, weighed as
        // it is billed. Past that the sessions are cut as one request cuts them.
        //
        // ponytail: one request always runs, and with triage on top it can count
        // as four analyses, so a payer with one left can end up three past it.
        // The plan's margin and the credit price are sized on that
        // (`account.ts:CREDIT_PRICE_USD`), and a credit balance carries it as
        // debt; cut the request down to the budget if it turns out to matter.
        maxPasses: affordableParts(
          quota.budget,
          (deepMaxChars() + deepMaxDiffChars()) / 3.65 + MAX_OUTPUT_TOKENS * OUTPUT_TOKEN_WEIGHT,
          deepMaxPasses(),
        ),
        onParts: async (parts) => {
          // Triage and the slowest part, each up to the call timeout, and a
          // minute for the diff and the comment around them.
          const minutes = Math.ceil((2 * llmTimeoutMs()) / 60_000) + 1;
          try {
            await upsertSticky(
              octokit,
              payload.repoFullName,
              payload.prNumber,
              stickyId,
              renderStarted(sessions.length, { parts, minutes }),
              true,
            );
          } catch (err) {
            log.warn({ err, ...context }, "failed to note the long read on the in-progress comment");
          }
        },
      },
    );
    await storeDigests(result.digests);

    // No session left and a transcript gone (`cascade.ts:load`), which may be the one
    // that did the work: retrying cannot bring a lost file back, and an analysis of
    // nothing is not a clean one. All of them read and none edited is no failure: it
    // is a pull request with no session, found out only after the comment opened.
    if (result.sessionIds.length === 0 && result.digests.length < sessions.length) {
      await closeFailed(result.stage, "a matched transcript could not be read");
      return;
    }

    const analysisId = await settle(
      octokit,
      payload,
      { ...result, candidateHash },
      stickyId,
      hadPriorFindings,
      log,
      context,
      true,
    );

    // Credits pay for what the plan had no room for: the whole run once the
    // cycle is spent, or the analyses a long run counted past its last one.
    // Spent here, not at the gate: only now is it known that the model was
    // actually called, and how much it read (`billing.ts:spendCredit`).
    const owed = analysesFor(result.tokensIn, result.tokensOut) - quota.planLeft;
    if (quota.creditPayerId && result.tokensIn > 0 && owed > 0) {
      await spendCredit(quota.creditPayerId, analysisId, owed);
      log.info({ ...context, payer: quota.creditPayerId, analysisId, credits: owed }, "spent credits on this run");
    }
    return analysisId;
  } catch (cause) {
    // Only the last attempt is worth a row: earlier ones are still going to run.
    if (isFinalAttempt(cause, attempts)) {
      await closeFailed(
        cause instanceof CascadeError ? cause.stage : "heuristics",
        cause instanceof Error ? cause.message : String(cause),
      );
    }
    throw cause;
  }
}

async function handle(
  job: Job,
  log: FastifyBaseLogger,
  octokitFor?: (installationId: number) => Promise<Octokit>,
  llm?: LlmProvider,
): Promise<string | undefined> {
  if (job.kind !== ANALYZE_PR) throw new Error(`unknown job kind: ${job.kind}`);
  return analyzePr(job.payload as AnalyzePrPayload, job.attempts, log, octokitFor, llm);
}

/** `octokitFor` and `llm` are what a test stands in for, as in `analyzePr`. */
export async function runJob(
  job: Job,
  log: FastifyBaseLogger,
  octokitFor?: (installationId: number) => Promise<Octokit>,
  llm?: LlmProvider,
): Promise<void> {
  try {
    const linked = await handle(job, log, octokitFor, llm);
    await withConnectionRetry(() =>
      prisma.job.update({
        where: { id: job.id },
        data: { status: "done", lockedAt: null, lastError: null },
      }),
    );
    // The comment links the report, quiet run or not, and its first read masks
    // every session again (`storage.ts:readTranscript`): seconds on a big one.
    // Built here, the reader finds it ready or joins the build under way. Only
    // once the job is done, so a build that takes the process down costs no
    // retry and no second comment; and awaited, so the worker's builds never
    // overlap one another or the next run's transcripts.
    //
    // ponytail: the build holds the event loop for its masking, 100 to 230 ms a
    // megabyte of session (9 s for 10 + 30 MB in production, up to a minute at
    // `MAX_TRANSCRIPT_BYTES`): the stall the first reader would cause, now paid
    // once for every settled run with sessions, and the next job waits as long.
    // Build the view in a `worker_threads` Worker if the stalls or the queue lag show.
    if (linked) {
      await loadReportView(linked).catch((error: unknown) =>
        log.warn({ jobId: job.id, analysisId: linked, err: error }, "could not build the report ahead of its reader"),
      );
    }
  } catch (cause) {
    const lastError = cause instanceof Error ? cause.message : String(cause);
    const delay = isFinalAttempt(cause, job.attempts) ? undefined : retryDelayMs(job.attempts);
    await withConnectionRetry(() =>
      prisma.job.update({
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
      }),
    );
    log.error({ err: cause, jobId: job.id, attempts: job.attempts, retryInMs: delay }, "job failed");
  }
}

/**
 * Polls the queue in this same process and returns a stop function.
 *
 * ponytail: one job per tick caps throughput at roughly 30 a minute. Widen the
 * tick or move to BullMQ + Redis if the queue starts lagging.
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
