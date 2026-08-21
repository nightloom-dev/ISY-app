import type { SignalCategory } from "isy/types";
import type { CascadeStage } from "./cascade.js";
import type { Signal } from "./stage2.js";

/**
 * Trailer that makes the comment findable again when the `PrComment` row is
 * gone (§6.4). Changing it orphans every comment already published.
 */
export const MARKER = "<!-- isy:report:v1 -->";

const HEADING = "### 🔍 ISY — agent session notes";
const NO_SIGNALS = "No signals in the latest revision. Previous findings were resolved or removed.";
const CLEAN = "Analysed, nothing above the publication threshold.";
const STAGE0 =
  "Sessions matched, but the stage-0 heuristics gate filtered them all out (too short or no file edits). Nothing to analyse.";

/** Human-readable names, never the machine keys (§8). */
const CATEGORY_LABELS: Record<SignalCategory, string> = {
  abandoned_approach: "Abandoned approach",
  unverified_assumption: "Unverified assumption",
  known_gap: "Known gap",
  test_modified_to_pass: "Test weakened to pass",
  external_dependency: "New dependency",
};

/** How far the cascade got, in the reviewer's words rather than §7's stage numbers. */
const STAGE_LABELS: Record<CascadeStage, string> = {
  heuristics: "heuristics",
  flash: "triage",
  pro: "deep analysis",
};

/** What one run of the cascade did, independent of what it found. */
export interface RunSummary {
  sessionCount: number;
  stage: CascadeStage;
  analysisId: string;
}

export interface ReportInput {
  /** Already deduped, thresholded and ordered by the gate (§7.6). */
  signals: readonly Signal[];
  sessionCount: number;
  analysisId: string;
}

/**
 * The report page is a separate day's work and the first thing on the cut list
 * (§15), so an unset base URL drops the link instead of printing a broken one.
 */
function reportLink(analysisId: string): string {
  const baseUrl = process.env.PUBLIC_BASE_URL;
  if (!baseUrl) return "";
  return `[full report](${baseUrl.replace(/\/+$/, "")}/r/${analysisId})`;
}

function sessionsPhrase(count: number): string {
  if (count === 0) return "no matching sessions";
  return `${count} session${count === 1 ? "" : "s"} analysed`;
}

/** The footer's lead line: the parts that exist, separated by a middle dot. */
function line(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(" · ");
}

/** One line per signal: the comment is scanned, not read (§8). */
function section(signal: Signal): string {
  const label = CATEGORY_LABELS[signal.category];
  const file = signal.files[0];
  const heading = file ? `**${label}** · \`${file}\`` : `**${label}**`;
  return `- ${heading} — ${signal.body}`;
}

function footer(lead?: string): string {
  // The empty report has no lead line, and a blank one would render as a gap.
  return ["---", lead, MARKER].filter(Boolean).join("\n");
}

/** Sticky body posted once sessions match, before the cascade runs (§6.4). */
export function renderStarted(sessionCount: number): string {
  const n = sessionCount === 1 ? "1 session" : `${sessionCount} sessions`;
  return [HEADING, `Analysis in progress — ${n} matched.`, footer()].join("\n\n");
}

/** The comment body for a pull request the gate cleared for publication (§8). */
export function renderReport({ signals, sessionCount, analysisId }: ReportInput): string {
  return [
    HEADING,
    signals.map(section).join("\n"),
    footer(line(sessionsPhrase(sessionCount), reportLink(analysisId))),
  ].join("\n\n");
}

/**
 * The comment for a run that found nothing worth publishing (§6.4 rule 4).
 * Updated rather than deleted: deletion breaks the links in the PR timeline.
 *
 * The lead line is what makes a clean pull request distinguishable from one
 * ISY never looked at — the run is on the record even when the report is
 * empty. A pull request with no sessions at all still gets no comment: that
 * silence is the product decision (§6.3), and the caller keeps it.
 *
 * `hadSignals` picks the wording: retiring findings that were published before
 * is a different message from a run that never had any. A clean run stopped at
 * stage 0 gets its own line so a heuristics reject is not read as "nothing above
 * the threshold" after a deep pass.
 */
export function renderNoSignals({
  sessionCount,
  stage,
  analysisId,
  hadSignals,
}: RunSummary & { hadSignals: boolean }): string {
  const body = hadSignals ? NO_SIGNALS : stage === "heuristics" && sessionCount > 0 ? STAGE0 : CLEAN;
  return [
    HEADING,
    body,
    footer(
      line(sessionsPhrase(sessionCount), sessionCount > 0 && STAGE_LABELS[stage], reportLink(analysisId)),
    ),
  ].join("\n\n");
}
