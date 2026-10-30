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
import { ranNothing, signalsOf, durationSecOf, prKey, stateOf, SEVERITY_RANK } from "./dashboard.js";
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
  | "over_limit"
  | "no_sessions"
  | "no_candidates"
  | "triage_declined"
  | "below_threshold"
  | "nothing_found";

export function verdictOf(row: Pick<AnalysisRow, "outcome" | "stage" | "sessionIds" | "signals">): Verdict {
  if (row.outcome === "published") return "published";
  if (row.outcome === "reused") return "reused";
  if (row.outcome === "error") return "error";
  // The plan ran out before the cascade started (`billing.ts`). Named rather
  // than folded into "no candidates": there were candidates, and the reader can
  // do something about this one.
  if (row.outcome === "over_limit") return "over_limit";
  if (row.stage === "heuristics") {
    return row.sessionIds.length === 0 ? "no_sessions" : "no_candidates";
  }
  if (row.stage === "flash") return "triage_declined";
  // The deep stage ran: the gate is the only thing left that can silence it.
  return signalsOf(row).length > 0 ? "below_threshold" : "nothing_found";
}

/**
 * Whether the run read a session and came to a conclusion about it. No signals
 * mean a clean result only from such a run: from any other they mean nobody looked.
 */
export function judged(row: Pick<AnalysisRow, "outcome" | "sessionIds">): boolean {
  return !ranNothing(row.outcome) && row.sessionIds.length > 0;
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
  /** A path a signal pointed at — what a hot file on the triage screen links to. */
  file?: string;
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
    // only when it produced nothing and this one did: a verdict beats a crash.
    if (ranNothing(held.outcome) && !ranNothing(row.outcome)) best.set(key, row);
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
  // Exact, not by suffix: the value comes from a hot-spot row, and that panel
  // counts the very strings the signals carry (`dashboard.ts:hotSpots`).
  if (filter.file && !signals.some((signal) => signal.files?.includes(filter.file!))) {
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
    // A run that computed nothing neither adds nor resolves — and it must not
    // reset the baseline the next real run is compared against.
    const failed = ranNothing(row.outcome);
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

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/**
 * How wide one bar is, in days.
 *
 * A short window read week by week is four bars, which is a number rather than
 * a shape — so a month is read day by day. Anything longer keeps the week: a
 * year of daily bars is 365 of them, and the day-to-day noise a trend exists to
 * average out would be all a reader could see.
 */
export function trendUnitDays(weeks: number): number {
  return weeks <= 4 ? 1 : 7;
}

/**
 * Signals per bucket, worst-first inside the bar.
 *
 * Within one bucket only the newest run of a pull request counts: five pushes
 * to the same branch are five rows and one piece of news, and counting them all
 * would make a busy day look like a bad one. A pull request that spans two
 * buckets contributes to both — that is the point of a trend.
 */
export function trendBuckets(
  rows: readonly AnalysisRow[],
  options: { weeks: number; now: number; unitDays?: number },
): TrendBucket[] {
  const { weeks, now } = options;
  const unit = (options.unitDays ?? trendUnitDays(weeks)) * DAY_MS;
  const count = Math.max(1, Math.round((weeks * WEEK_MS) / unit));
  const buckets: AnalysisRow[][] = Array.from({ length: count }, () => []);
  const oldest = now - count * unit;

  for (const row of rows) {
    const at = row.createdAt.getTime();
    if (at < oldest || at > now) continue;
    const index = count - 1 - Math.floor((now - at) / unit);
    if (index >= 0 && index < count) buckets[index]!.push(row);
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
      start: new Date(now - (count - index) * unit).toISOString().slice(0, 10),
      prs: latest.length,
      counts,
    };
  });
}

export interface CategoryCount {
  category: string;
  count: number;
  /** The worst severity the category was seen at — what colours its bar. */
  dominant: UiSeverity;
}

/**
 * How often each category shows up in the window.
 *
 * The same aggregate as the hot files it stands next to, one column over: a
 * path answers "where", a category answers "what kind", and only the second
 * can be acted on without opening a file.
 *
 * Only the newest run of a pull request counts, for the reason `trendBuckets`
 * gives: five pushes to one branch repeat the same finding.
 */
export function categoryCounts(rows: readonly AnalysisRow[]): CategoryCount[] {
  const byCategory = new Map<string, { count: number; dominant: UiSeverity }>();
  const latest = latestRunPerPr(
    [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
  );

  for (const row of latest) {
    for (const signal of signalsOf(row)) {
      const severity = uiSeverity(signal.severity);
      const entry = byCategory.get(signal.category);
      if (!entry) {
        byCategory.set(signal.category, { count: 1, dominant: severity });
        continue;
      }
      entry.count += 1;
      if (SEVERITY_RANK[severity] > SEVERITY_RANK[entry.dominant]) entry.dominant = severity;
    }
  }

  return [...byCategory.entries()]
    .map(([category, entry]) => ({ category, ...entry }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        SEVERITY_RANK[b.dominant] - SEVERITY_RANK[a.dominant] ||
        a.category.localeCompare(b.category),
    );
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

export interface CleanPrs {
  /** Pull requests whose newest run found nothing at all. */
  clean: number;
  /** Pull requests the pair was computed over — those ISY actually read. */
  prs: number;
}

/**
 * How much of the work went through without a single finding.
 *
 * Read off the newest run of each pull request, and only of the runs that are
 * evidence: a crashed run computed nothing, and a run with no session behind it
 * never saw the work — counting either as clean would pay the screen a
 * compliment the pipeline did not earn. "Nothing found" means nothing in
 * `Analysis.signals`, which is the kept list rather than the published one
 * (`queue.ts:recordAnalysis`), so a finding the display threshold held back
 * still makes the pull request unclean.
 */
export function cleanPrs(rows: readonly AnalysisRow[]): CleanPrs {
  const latest = latestRunPerPr(
    [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
  );
  const read = latest.filter(judged);
  return {
    clean: read.filter((row) => signalsOf(row).length === 0).length,
    prs: read.length,
  };
}

export interface AgentStat {
  agent: UiAgent;
  prs: number;
  signals: number;
  /** Signals per pull request — the column the comparison is actually made on. */
  perPr: number;
}

/**
 * One line per CLI: how much it was used and how much it left behind.
 *
 * The question this answers is which agent produces the fewest findings, and a
 * raw count cannot answer it — the agent that wrote the most pull requests
 * would always look worst. `perPr` is the comparable number; `prs` is there so
 * a ratio taken over two pull requests is not read as a verdict.
 *
 * A pull request is attributed to the agent of its newest run, the same row the
 * log shows, and counted once.
 */
export function agentMix(
  rows: readonly AnalysisRow[],
  sessions: ReadonlyMap<string, SessionRow>,
): AgentStat[] {
  const byAgent = new Map<UiAgent, { prs: number; signals: number }>();
  const latest = latestRunPerPr(
    [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
  );

  for (const row of latest) {
    // Nothing was read, so it says nothing about the agent it would have read.
    if (ranNothing(row.outcome)) continue;
    const agent = agentOf(row, sessions);
    const entry = byAgent.get(agent) ?? { prs: 0, signals: 0 };
    entry.prs += 1;
    entry.signals += signalsOf(row).length;
    byAgent.set(agent, entry);
  }

  return [...byAgent.entries()]
    .map(([agent, entry]) => ({
      agent,
      ...entry,
      perPr: Math.round((entry.signals / entry.prs) * 10) / 10,
    }))
    .sort((a, b) => b.perPr - a.perPr || b.signals - a.signals || a.agent.localeCompare(b.agent));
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
 * not select), an upload that simply has not been matched yet — none of them
 * appear anywhere else, and their absence reads as "the upload failed".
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
    if (ranNothing(row.outcome)) continue;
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
