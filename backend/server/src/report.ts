import type { SignalCategory } from "isy/types";
import type { Signal } from "./stage2.js";

/**
 * Trailer that makes the comment findable again when the `PrComment` row is
 * gone (§6.4). Changing it orphans every comment already published.
 */
export const MARKER = "<!-- isy:report:v1 -->";

const HEADING = "### 🔍 ISY — agent session notes";
const NO_SIGNALS = "No signals in the latest revision. Previous findings were resolved or removed.";

/** Human-readable names, never the machine keys (§8). */
const CATEGORY_LABELS: Record<SignalCategory, string> = {
  abandoned_approach: "Abandoned approach",
  unverified_assumption: "Unverified assumption",
  known_gap: "Known gap",
  test_modified_to_pass: "Test weakened to pass",
  external_dependency: "New dependency",
};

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
  return ` · [full report](${baseUrl.replace(/\/+$/, "")}/r/${analysisId})`;
}

function section(signal: Signal): string {
  const label = CATEGORY_LABELS[signal.category];
  const file = signal.files[0];
  const heading = file ? `**${label}** · \`${file}\`` : `**${label}**`;
  return `${heading}\n${signal.body}`;
}

function footer(lead?: string): string {
  // The empty report has no lead line, and a blank one would render as a gap.
  return ["---", lead, MARKER].filter(Boolean).join("\n");
}

/** The comment body for a pull request the gate cleared for publication (§8). */
export function renderReport({ signals, sessionCount, analysisId }: ReportInput): string {
  const sessions = `${sessionCount} session${sessionCount === 1 ? "" : "s"} analysed`;
  return [HEADING, ...signals.map(section), footer(`${sessions}${reportLink(analysisId)}`)].join(
    "\n\n",
  );
}

/**
 * What an existing comment becomes once its signals are gone (§6.4 rule 4).
 * Updated rather than deleted: deletion breaks the links in the PR timeline.
 */
export function renderEmptyReport(): string {
  return [HEADING, NO_SIGNALS, footer()].join("\n\n");
}
