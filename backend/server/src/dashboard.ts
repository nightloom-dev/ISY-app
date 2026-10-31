import { maskSignals } from "./mask.js";
import { CATEGORY_LABELS, agentPromptText } from "./report.js";
import { frictionScore, isClean } from "./report-view.js";
import { uiAgent, uiPrTitle, uiSeverity } from "./serialize.js";
import type { UiAgent, UiSeverity } from "./serialize.js";
import type { Signal } from "./stage2.js";
import type { PrState } from "./webhooks.js";

/**
 * The triage screen, derived from rows that already exist. Every number here is
 * an aggregate over `Analysis.signals` computed per request — no counter column
 * is kept in step with anything.
 *
 * ponytail: aggregation in JavaScript over the recent rows, not in SQL. At one
 * row per webhook that is nothing; add the columns when a repository's history
 * stops fitting in `HISTORY_SCAN`.
 */

/** How many recent analyses the aggregates look at. Beyond this, the archive is the archive. */
export const HISTORY_SCAN = 500;

export interface AnalysisRow {
  id: string;
  repoFullName: string;
  prNumber: number;
  prTitle: string | null;
  prBranch: string | null;
  sessionIds: string[];
  outcome: string;
  signals: unknown;
  createdAt: Date;
  /**
   * Columns only the history screen selects. Optional so the triage queries can
   * keep asking for the narrow row: a card has no use for what a run cost.
   */
  prHeadSha?: string;
  stage?: string;
  costUsd?: number | null;
  durationMs?: number | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
}

export interface SessionRow {
  id: string;
  agent: string | null;
  startedAt: Date;
  endedAt: Date;
}

/** A session as the history screen lists it, which is more than an analysis knows. */
export interface SessionLogSource extends SessionRow {
  repoFullName: string;
  branch: string;
  hasFileEdits: boolean | null;
}

export type PrStatus = "ready" | "pending" | "reanalyzing";

/**
 * State of the pull request itself, as opposed to `PrStatus`, which is where the
 * analysis got to. Only the `pull_request` webhook writes it, so a pull request
 * that was closed before ISY was installed has no row — see `stateOf`.
 */
export type PrStates = ReadonlyMap<string, PrState>;

export interface ActivePR {
  id: string;
  score: number | null;
  status: PrStatus;
  agent: UiAgent;
  repo: string;
  number: number;
  branch: string;
  title: string;
  updatedAt: string;
  counts: Partial<Record<UiSeverity, number>>;
  href: string;
}


/** One finding as `isy notes` prints it: what the reviewer scans, plus the task itself. */
export interface TerminalNote {
  label: string;
  severity: string;
  confidence: number;
  file: string | null;
  line: number | null;
  prompt: string;
}

export interface HotSpot {
  path: string;
  failures: number;
  dominant: UiSeverity;
}

/**
 * A run that produced no verdict at all: it crashed, or the plan stopped it
 * before the first model call (`billing.ts`). Neither one found anything and
 * neither one found nothing, so every counter has to skip both, though they
 * name the sessions they matched.
 */
export function ranNothing(outcome: string): boolean {
  return outcome === "error" || outcome === "over_limit";
}

// Widened past `AnalysisRow` on purpose: the account screen reads one run per
// pull request and selects nothing but the signals, and a door only one query
// shape fits is a door the next query goes around.
export function signalsOf(row: { signals: unknown }): Signal[] {
  // The one door onto stored signals for every dashboard answer, so masking an
  // analysis written before the rule existed happens once, here.
  return Array.isArray(row.signals) ? maskSignals(row.signals as unknown as Signal[]) : [];
}

function scoreOfSignals(signals: readonly Signal[]): number {
  return frictionScore(signals.map((signal) => uiSeverity(signal.severity)));
}

/**
 * The friction score of a stored run, without the sessions behind it. The
 * archive filters on this before it pages (`routes/dashboard.ts`), and fetching
 * a session per row only to drop the row would undo the one-query rule above.
 */
export function scoreOf(row: AnalysisRow): number {
  return scoreOfSignals(signalsOf(row));
}

/**
 * Which tab a pull request belongs to. `clean` is the quiet half — runs ISY had
 * nothing to say about — and it is deliberately not the same test as
 * `isClean(score)` alone: an analysis still in flight scores 1 because it has
 * no signals *yet*, and hiding it would make a freshly opened pull request
 * vanish for the length of a cascade.
 */
export type DashboardView = "work" | "clean";

export function parseView(value: string | undefined): DashboardView {
  return value === "clean" ? "clean" : "work";
}

export function viewOfPr(pr: ActivePR): DashboardView {
  if (pr.status !== "ready" || pr.score === null) return "work";
  return isClean(pr.score) ? "clean" : "work";
}

export function viewOfRow(row: AnalysisRow): DashboardView {
  return isClean(scoreOf(row)) ? "clean" : "work";
}

/**
 * The repository filter, applied on the server for the same reason the tab is:
 * the counts beside the tabs have to agree with the list under them, and the
 * archive is paged, so a filter in the browser would disagree with `total`.
 *
 * Narrows the user's scope, never widens it — a repository they never uploaded
 * a session for is not a filter but a scope violation, and an unknown name
 * leaves the scope as it was rather than emptying the screen.
 */
export function scopeTo(repos: string[], repo: string | undefined): string[] {
  return repo && repos.includes(repo) ? [repo] : repos;
}

/** Both halves at once: the tab that is shown, and the count on the other tab. */
export function splitBy<T>(items: readonly T[], viewOf: (item: T) => DashboardView): Record<DashboardView, T[]> {
  const split: Record<DashboardView, T[]> = { work: [], clean: [] };
  for (const item of items) split[viewOf(item)].push(item);
  return split;
}

export function viewCounts(split: Record<DashboardView, readonly unknown[]>): Record<DashboardView, number> {
  return { work: split.work.length, clean: split.clean.length };
}

/**
 * The stored signals as terminal notes. The prompt is the same text the pull
 * request comment carries, built by the same function, so the comment and the
 * terminal can never drift apart.
 */
export function terminalNotes(row: AnalysisRow): TerminalNote[] {
  return signalsOf(row).map((signal) => ({
    label: CATEGORY_LABELS[signal.category],
    severity: signal.severity,
    confidence: signal.confidence,
    file: signal.files[0] ?? null,
    line: signal.diffLine,
    prompt: agentPromptText(signal, { repoFullName: row.repoFullName, prNumber: row.prNumber }),
  }));
}

/** The report page is a front-end route; the server only ever hands out its path. */
function href(row: AnalysisRow): string {
  return `/pr/${row.id}`;
}

function titleOf(row: AnalysisRow): string {
  return uiPrTitle(row.prTitle);
}

/**
 * The newest run per pull request. Rows arrive newest first, so the first one
 * seen for a pull request wins, which is the `max(createdAt)` the UI expects.
 *
 * Errored runs computed nothing, so a pull request whose latest attempt failed
 * shows the last verdict that actually has signals rather than an empty card.
 */
export function latestPerPr(rows: readonly AnalysisRow[]): AnalysisRow[] {
  const seen = new Map<string, AnalysisRow>();
  for (const row of rows) {
    if (ranNothing(row.outcome)) continue;
    const key = `${row.repoFullName}#${row.prNumber}`;
    if (!seen.has(key)) seen.set(key, row);
  }
  return [...seen.values()];
}

export function severityCounts(signals: readonly Signal[]): Partial<Record<UiSeverity, number>> {
  const counts: Partial<Record<UiSeverity, number>> = {};
  for (const signal of signals) {
    const severity = uiSeverity(signal.severity);
    counts[severity] = (counts[severity] ?? 0) + 1;
  }
  return counts;
}

/**
 * The status is not a column. A queued or running job for this pull request
 * means work is in flight, and whether an earlier verdict exists is what
 * separates a first analysis from a re-analysis.
 */
export function statusOf(row: AnalysisRow, queued: ReadonlySet<string>): PrStatus {
  if (!queued.has(`${row.repoFullName}#${row.prNumber}`)) return "ready";
  return row.outcome === "published" || row.outcome === "silent" ? "reanalyzing" : "pending";
}

export function prKey(repoFullName: string, prNumber: number): string {
  return `${repoFullName}#${prNumber}`;
}

/**
 * A missing row means open, not unknown: state is only ever written by a
 * `closed` or `reopened` webhook, so every pull request starts without one and
 * gains it the moment it stops being open.
 */
export function stateOf(row: AnalysisRow, states: PrStates): PrState {
  return states.get(prKey(row.repoFullName, row.prNumber)) ?? "open";
}

/**
 * Zone 1: one card per still-open pull request (the empty state reads "No open
 * pull requests"). A closed one moves to the archive rather than disappearing —
 * `archivedPrs` is the other half of the same split. One whose newest run ended
 * silent with no session gets no card: nobody read anything about it, and a card
 * would score it clean.
 */
export function activePrs(
  rows: readonly AnalysisRow[],
  sessions: ReadonlyMap<string, SessionRow>,
  queued: ReadonlySet<string>,
  states: PrStates,
): ActivePR[] {
  return latestPerPr(rows)
    .filter((row) => stateOf(row, states) === "open")
    .filter((row) => row.outcome !== "silent" || row.sessionIds.length > 0)
    .map((row) => {
      const signals = signalsOf(row);
      const agent = row.sessionIds
        .map((id) => sessions.get(id)?.agent)
        .find((value) => value != null);

      return {
        id: row.id,
        // A run with no signals is not a missing score: it is a clean one.
        score: scoreOfSignals(signals),
        status: statusOf(row, queued),
        agent: uiAgent(agent),
        repo: row.repoFullName,
        number: row.prNumber,
        branch: row.prBranch ?? "",
        title: titleOf(row),
        updatedAt: row.createdAt.toISOString(),
        counts: severityCounts(signals),
        href: href(row),
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Session wall-clock behind one analysis, summed. */
export function durationSecOf(
  row: AnalysisRow,
  sessions: ReadonlyMap<string, SessionRow>,
): number {
  return row.sessionIds.reduce((total, id) => {
    const session = sessions.get(id);
    if (!session) return total;
    return total + Math.max(0, Math.round((session.endedAt.getTime() - session.startedAt.getTime()) / 1000));
  }, 0);
}

/**
 * Zone 2 of the triage screen used to be the archive of closed pull requests;
 * it is now a screen of its own — `history.ts`, which lists open ones too and
 * keeps the runs the split below throws away.
 */

const HOT_SPOT_LIMIT = 6;
export const SEVERITY_RANK: Record<UiSeverity, number> = { critical: 3, friction: 2, assumption: 1 };

/**
 * Files that keep coming back, worst first. `dominant` is the worst severity
 * ever seen on a file, not the most frequent one: a single critical still means
 * the file broke something, and a file that never got past assumptions should
 * not outrank it just by showing up more often. Count only orders files that
 * share a severity.
 */
export function hotSpots(rows: readonly AnalysisRow[]): { items: HotSpot[]; sessions: number } {
  const byPath = new Map<string, { failures: number; dominant: UiSeverity }>();
  const sessions = new Set<string>();

  for (const row of rows) {
    if (!ranNothing(row.outcome)) for (const id of row.sessionIds) sessions.add(id);
    for (const signal of signalsOf(row)) {
      const severity = uiSeverity(signal.severity);
      for (const path of signal.files ?? []) {
        const entry = byPath.get(path);
        if (!entry) {
          byPath.set(path, { failures: 1, dominant: severity });
          continue;
        }
        entry.failures += 1;
        if (SEVERITY_RANK[severity] > SEVERITY_RANK[entry.dominant]) entry.dominant = severity;
      }
    }
  }

  const items = [...byPath.entries()]
    .map(([path, entry]) => ({ path, ...entry }))
    .sort(
      (a, b) =>
        SEVERITY_RANK[b.dominant] - SEVERITY_RANK[a.dominant] ||
        b.failures - a.failures ||
        a.path.localeCompare(b.path),
    )
    .slice(0, HOT_SPOT_LIMIT);

  return { items, sessions: sessions.size };
}

/** Repositories with how many pull requests are currently on the triage list. */
export function repoList(
  repoFullNames: readonly string[],
  active: readonly ActivePR[],
  /** What the plan may be opened on (`account.ts:visibleRepos`); the rest list as locked. */
  visible: readonly string[] = repoFullNames,
): { id: string; name: string; active: number; locked: boolean }[] {
  const allowed = new Set(visible);
  return repoFullNames
    .map((name) => ({
      id: name,
      name,
      active: active.filter((pr) => pr.repo === name).length,
      locked: !allowed.has(name),
    }))
    .sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
}

/** The agent column alone: callers that need no other field should select none. */
export function agentsSeen(sessions: readonly { agent: string | null }[]): UiAgent[] {
  const seen = new Set<UiAgent>();
  for (const session of sessions) if (session.agent) seen.add(uiAgent(session.agent));
  return [...seen];
}

export function parseWindowDays(window?: string, defaultDays = 7): number {
  switch (window) {
    case "6h":
      return 0.25;
    case "24h":
    case "1d":
    case "day":
      return 1;
    case "2w":
    case "14d":
      return 14;
    case "1m":
    case "30d":
    case "month":
      return 30;
    case "7d":
    case "week":
    default:
      return defaultDays;
  }
}
