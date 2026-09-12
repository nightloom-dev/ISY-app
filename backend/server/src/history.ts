/**
 * The history screen. Everything here is an aggregate over rows the pipeline
 * already writes — no counter column, no new table, and no second pass over a
 * transcript: `Analysis` keeps one row per run, and the triage screen throws
 * all but the newest of them away (`dashboard.ts:latestPerPr`). This module is
 * where the discarded half is read back.
 *
 * ponytail: the window is `HISTORY_SCAN` rows, aggregated in JavaScript, same
 * bound and same reason as the dashboard. When a repository outgrows it, these
 * functions become SQL and their tests stay as they are.
 */
import { signalsOf, durationSecOf, prKey, stateOf } from "./dashboard.js";
import type { AnalysisRow, SessionLogSource, SessionRow, PrStates } from "./dashboard.js";
import { dedupeKey } from "./gate.js";
import { frictionScore } from "./report-view.js";
import { uiAgent, uiPrTitle, uiSeverity } from "./serialize.js";
import type { UiAgent, UiSeverity } from "./serialize.js";
import type { Signal } from "./stage2.js";
import type { PrState } from "./webhooks.js";

/**
 * Why this run said what it said. Not a stored column: `outcome` plus the stage
 * the cascade stopped at already carries it, and the pair is written on every
 * run (`queue.ts:recordAnalysis`). A silent run that reached the deep stage with
 * signals on it was cut by the gate; one that reached it with none found
 * nothing; one that stopped at the heuristics never had a candidate to pay for.
 *
 * This is the answer to the only support question the product gets — "I pushed
 * and ISY wrote nothing, is it broken?" — and until now it lived in
 * `$ISY_DATA_DIR/llm/**` on the server.
 */
export type Verdict =
  | "published"
  | "reused"
  | "error"
  | "no_sessions"
  | "no_candidates"
  | "triage_declined"
  | "below_threshold"
  | "nothing_found";

export function verdictOf(row: AnalysisRow): Verdict {
  if (row.outcome === "published") return "published";
  if (row.outcome === "reused") return "reused";
  if (row.outcome === "error") return "error";
  if (row.stage === "heuristics") {
    return row.sessionIds.length === 0 ? "no_sessions" : "no_candidates";
  }
  if (row.stage === "flash") return "triage_declined";
  // The deep stage ran: the gate is the only thing left that can silence it.
  return signalsOf(row).length > 0 ? "below_threshold" : "nothing_found";
}

export interface HistoryRow {
  id: string;
  date: string;
  repo: string;
  number: number;
  title: string;
  state: PrState;
  agent: UiAgent;
  verdict: Verdict;
  score: number;
  durationSec: number;
  insightCount: number;
  /** Runs on this pull request inside the window — how long the chain is. */
  runs: number;
  href: string;
}

export interface HistoryFilter {
  repo?: string;
  agent?: UiAgent;
  category?: string;
  severity?: UiSeverity;
  verdict?: Verdict;
  state?: PrState;
  /** Runs older than this are not listed. */
  since?: Date;
}

/**
 * The newest run per pull request, errors included.
 *
 * `latestPerPr` drops error rows so a card never renders empty; history has the
 * opposite duty. A failed run is the thing the reader came to see, and hiding
 * it is what made a crash look like silence.
 */
export function latestRunPerPr(rows: readonly AnalysisRow[]): AnalysisRow[] {
  const best = new Map<string, AnalysisRow>();
  for (const row of rows) {
    const key = prKey(row.repoFullName, row.prNumber);
    const held = best.get(key);
    if (!held) {
      best.set(key, row);
      continue;
    }
    // Rows arrive newest first, so the held row is never older. It is replaced
    // only when it errored and this one did not: a verdict beats a crash.
    if (held.outcome === "error" && row.outcome !== "error") best.set(key, row);
  }
  return [...best.values()];
}

export function runsPerPr(rows: readonly AnalysisRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = prKey(row.repoFullName, row.prNumber);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function agentOf(row: AnalysisRow, sessions: ReadonlyMap<string, SessionRow>): UiAgent {
  const agent = row.sessionIds.map((id) => sessions.get(id)?.agent).find((value) => value != null);
  return uiAgent(agent);
}

function matches(row: HistoryRow, signals: readonly Signal[], filter: HistoryFilter): boolean {
  if (filter.repo && row.repo !== filter.repo) return false;
  if (filter.agent && row.agent !== filter.agent) return false;
  if (filter.verdict && row.verdict !== filter.verdict) return false;
  if (filter.state && row.state !== filter.state) return false;
  if (filter.category && !signals.some((signal) => signal.category === filter.category)) {
    return false;
  }
  if (filter.severity && !signals.some((s) => uiSeverity(s.severity) === filter.severity)) {
    return false;
  }
  return true;
}

/**
 * One row per pull request, newest run first — open ones included.
 *
 * The dashboard's archive lists what stopped being open (`archivedPrs`), because
 * an open pull request is already a card above it. History is the other reading:
 * a pull request is a thing that happened, and whether it is still open says
 * nothing about whether its run is worth looking at.
 */
export function historyRows(
  rows: readonly AnalysisRow[],
  sessions: ReadonlyMap<string, SessionRow>,
  states: PrStates,
  filter: HistoryFilter = {},
): HistoryRow[] {
  const window = filter.since ? rows.filter((row) => row.createdAt >= filter.since!) : rows;
  const runs = runsPerPr(window);

  return latestRunPerPr(window)
    .map((row) => {
      const signals = signalsOf(row);
      const built: HistoryRow = {
        id: row.id,
        date: row.createdAt.toISOString().slice(0, 10),
        repo: row.repoFullName,
        number: row.prNumber,
        title: uiPrTitle(row.prTitle),
        state: stateOf(row, states),
        agent: agentOf(row, sessions),
        verdict: verdictOf(row),
        score: frictionScore(signals.map((signal) => uiSeverity(signal.severity))),
        durationSec: durationSecOf(row, sessions),
        insightCount: signals.length,
        runs: runs.get(prKey(row.repoFullName, row.prNumber)) ?? 1,
        href: `/pr/${row.id}`,
      };
      return { built, signals, at: row.createdAt.getTime() };
    })
    .filter(({ built, signals }) => matches(built, signals, filter))
    // By the run's own clock, not by the `date` column: two runs on one day are
    // ordered by when they happened, and the id is random (`tokens.ts:randomId`).
    .sort((a, b) => b.at - a.at)
    .map(({ built }) => built);
}

export interface RunRow {
  id: string;
  at: string;
  sha: string | null;
  stage: string | null;
  verdict: Verdict;
  insightCount: number;
  /** Signals this run carries that the run before it did not. */
  added: number;
  /** Signals the run before it carried and this one does not — usually a fix. */
  resolved: number;
  href: string;
}

/**
 * The chain of runs on one pull request, oldest first, with the signal delta
 * between neighbours. The delta is what the screen is for: a signal that
 * disappears on the next push was almost always fixed, and one that survives to
 * the merge was not. Identity is the gate's own dedupe key, so "the same
 * finding" means here exactly what it means when the comment is assembled.
 */
export function runChain(rows: readonly AnalysisRow[]): RunRow[] {
  const ordered = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  let previous = new Set<string>();

  return ordered.map((row) => {
    const signals = signalsOf(row);
    const keys = new Set(signals.map(dedupeKey));
    // An errored run computed nothing, so it neither adds nor resolves — and it
    // must not reset the baseline the next real run is compared against.
    const failed = row.outcome === "error";
    const added = failed ? 0 : [...keys].filter((key) => !previous.has(key)).length;
    const resolved = failed ? 0 : [...previous].filter((key) => !keys.has(key)).length;
    if (!failed) previous = keys;

    return {
      id: row.id,
      at: row.createdAt.toISOString(),
      sha: row.prHeadSha ?? null,
      stage: row.stage ?? null,
      verdict: verdictOf(row),
      insightCount: signals.length,
      added,
      resolved,
      href: `/pr/${row.id}`,
    };
  });
}

export interface TrendBucket {
  /** ISO date of the bucket's first day. */
  start: string;
  prs: number;
  counts: Record<UiSeverity, number>;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Signals per week, worst-first inside the bar.
 *
 * Within one bucket only the newest run of a pull request counts: five pushes
 * to the same branch are five rows and one piece of news, and counting them all
 * would make a week look bad for being busy. A pull request that spans two
 * weeks contributes to both — that is the point of a trend.
 */
export function trendBuckets(
  rows: readonly AnalysisRow[],
  options: { weeks: number; now: number },
): TrendBucket[] {
  const { weeks, now } = options;
  const buckets: AnalysisRow[][] = Array.from({ length: weeks }, () => []);
  const oldest = now - weeks * WEEK_MS;

  for (const row of rows) {
    const at = row.createdAt.getTime();
    if (at < oldest || at > now) continue;
    const index = weeks - 1 - Math.floor((now - at) / WEEK_MS);
    if (index >= 0 && index < weeks) buckets[index]!.push(row);
  }

  return buckets.map((bucketRows, index) => {
    const counts: Record<UiSeverity, number> = { critical: 0, friction: 0, assumption: 0 };
    const latest = latestRunPerPr(
      [...bucketRows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    );
    for (const row of latest) {
      for (const signal of signalsOf(row)) counts[uiSeverity(signal.severity)] += 1;
    }
    return {
      start: new Date(now - (weeks - index) * WEEK_MS).toISOString().slice(0, 10),
      prs: latest.length,
      counts,
    };
  });
}

export interface SpendSummary {
  runs: number;
  /** Runs answered from an unchanged `candidateHash` — no model was called. */
  reused: number;
  paid: number;
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  /** Median wall time of a run, in milliseconds. Null when nothing ran. */
  medianDurationMs: number | null;
}

/**
 * What the window cost. Every field is already written on each run and read by
 * nobody (`queue.ts:recordAnalysis`); on a paid plan this is the billing view,
 * and on a free one it is the evidence that the cascade saves what it claims —
 * `reused` runs and runs that stopped at the heuristics cost nothing at all.
 */
export function spendSummary(rows: readonly AnalysisRow[]): SpendSummary {
  const durations: number[] = [];
  const summary: SpendSummary = {
    runs: rows.length,
    reused: 0,
    paid: 0,
    costUsd: 0,
    tokensIn: 0,
    tokensOut: 0,
    medianDurationMs: null,
  };

  for (const row of rows) {
    if (row.outcome === "reused") summary.reused += 1;
    const cost = row.costUsd ?? 0;
    if (cost > 0) summary.paid += 1;
    summary.costUsd += cost;
    summary.tokensIn += row.tokensIn ?? 0;
    summary.tokensOut += row.tokensOut ?? 0;
    if (row.durationMs != null) durations.push(row.durationMs);
  }

  // Median, not mean: one 400-second deep run on a huge diff is not what a run
  // takes, and the mean says it is.
  if (durations.length > 0) {
    durations.sort((a, b) => a - b);
    summary.medianDurationMs = durations[Math.floor(durations.length / 2)]!;
  }
  // Fractions of a cent accumulate float noise over hundreds of rows.
  summary.costUsd = Math.round(summary.costUsd * 10_000) / 10_000;
  return summary;
}

export interface FollowThrough {
  /** Findings that were gone by the pull request's last run. */
  resolved: number;
  /** Findings that were still there. */
  outstanding: number;
  /** Pull requests the pair was computed over — those with more than one run. */
  prs: number;
}

/**
 * How much of what ISY said was acted on.
 *
 * Only pull requests with more than one run can answer: with a single run there
 * is no "after". A finding present in some earlier run and absent from the last
 * one counts as resolved — the agent pushed again and it went away — and one
 * still standing in the last run counts as outstanding.
 *
 * ponytail: "gone" is not "fixed". A finding can also disappear because the
 * edit was reverted or the file left the diff. The rate is a trend to watch,
 * not a number to bill on; making it exact needs the diff of each push, which
 * is a GitHub call per run.
 */
export function followThrough(rows: readonly AnalysisRow[]): FollowThrough {
  const byPr = new Map<string, AnalysisRow[]>();
  for (const row of rows) {
    const key = prKey(row.repoFullName, row.prNumber);
    byPr.set(key, [...(byPr.get(key) ?? []), row]);
  }

  const result: FollowThrough = { resolved: 0, outstanding: 0, prs: 0 };
  for (const prRows of byPr.values()) {
    const chain = runChain(prRows);
    if (chain.length < 2) continue;
    const last = chain[chain.length - 1]!;
    result.prs += 1;
    result.outstanding += last.insightCount;
    for (const run of chain) result.resolved += run.resolved;
  }
  return result;
}

export interface SessionLogRow {
  id: string;
  date: string;
  agent: UiAgent;
  repo: string;
  branch: string;
  durationSec: number;
  /** Null means no version of this session has been parsed yet. */
  hasFileEdits: boolean | null;
  /** The pull request the session ended up in, if any. */
  pr: { repo: string; number: number; href: string } | null;
}

/**
 * One row per uploaded session, newest first.
 *
 * This is the only screen a session can reach without a pull request. A branch
 * that never opened one, a session with no file edits (which `matching.ts` will
 * not select, §6.3), an upload that simply has not been matched yet — none of
 * them appear anywhere else, and their absence reads as "the upload failed".
 */
export function sessionLogRows(
  /** Newest first: the caller orders by `startedAt`, and the log keeps that. */
  sessions: readonly SessionLogSource[],
  analyses: readonly AnalysisRow[],
  filter: { repo?: string; agent?: UiAgent } = {},
): SessionLogRow[] {
  const pr = new Map<string, { repo: string; number: number; href: string }>();
  // Newest analysis last so it wins: a session re-analysed on a later push
  // belongs to the run a reader would open.
  for (const row of [...analyses].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    if (row.outcome === "error") continue;
    for (const id of row.sessionIds) {
      pr.set(id, { repo: row.repoFullName, number: row.prNumber, href: `/pr/${row.id}` });
    }
  }

  return sessions
    .map((session) => ({
      id: session.id,
      date: session.startedAt.toISOString().slice(0, 10),
      agent: uiAgent(session.agent),
      repo: session.repoFullName,
      branch: session.branch,
      durationSec: Math.max(
        0,
        Math.round((session.endedAt.getTime() - session.startedAt.getTime()) / 1000),
      ),
      hasFileEdits: session.hasFileEdits,
      pr: pr.get(session.id) ?? null,
    }))
    .filter((row) => !filter.repo || row.repo === filter.repo)
    .filter((row) => !filter.agent || row.agent === filter.agent);
}
