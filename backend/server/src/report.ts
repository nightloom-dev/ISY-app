import { createHash } from "node:crypto";
import type { SignalCategory } from "isy/types";
import type { CascadeStage } from "./cascade.js";
import { SURVIVAL_EXEMPT } from "./gate.js";
import type { SignalEvidence } from "./evidence.js";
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
  unverified_fix: "Never run after the change",
  error_suppressed: "Error suppressed",
  destructive_command: "Destructive command",
  user_correction_ignored: "Correction not applied",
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

/** Where the report is being posted: everything a link into the code needs. */
export interface PrRef {
  repoFullName: string;
  prNumber: number;
  prHeadSha: string;
}

export interface ReportInput extends PrRef {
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

/** GitHub anchors a file in the Files tab by the sha256 of its path. */
function fileAnchor(path: string): string {
  return createHash("sha256").update(path).digest("hex");
}

/**
 * The file as a link the reviewer can follow: into the diff when the model
 * placed the signal on a line, at the head commit otherwise. A path is what the
 * model read out of a transcript, so it is normalised but never trusted to be
 * in the diff — a link to a file GitHub cannot find lands on the Files tab,
 * which is where the reviewer was going anyway.
 */
function fileLink(file: string, diffLine: number | null, pr: PrRef): string {
  const path = file.replace(/^\.?\/+/, "");
  const href =
    diffLine === null
      ? `https://github.com/${pr.repoFullName}/blob/${pr.prHeadSha}/${encodeURI(path)}`
      : `https://github.com/${pr.repoFullName}/pull/${pr.prNumber}/files#diff-${fileAnchor(path)}R${diffLine}`;
  return `[\`${path}\`](${href})`;
}

/**
 * The scannable half of a signal: what it is, how sure the model was, and where
 * to look. Severity and confidence are printed because the gate already ranks
 * on them — hiding them leaves the reviewer guessing why a note is here (§7.6).
 */
function heading(signal: Signal, pr: PrRef): string {
  const file = signal.files[0];
  const more = signal.files.length - 1;

  return line(
    `**${CATEGORY_LABELS[signal.category]}**`,
    signal.severity,
    `${Math.round(signal.confidence * 100)}%`,
    file && fileLink(file, signal.diffLine, pr),
    more > 0 && `+${more} file${more === 1 ? "" : "s"}`,
    // Tautological for the categories that are about absence in the first place.
    !signal.survivedToDiff && !SURVIVAL_EXEMPT.has(signal.category) && "not in the diff",
  );
}

/** `HH:MM` in UTC, or nothing when the transcript carried no usable timestamp. */
function clock(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString().slice(11, 16);
}

/**
 * The tool calls behind the note, folded away. Collapsed rather than inline
 * because §8 is explicit that the comment is scanned: the trail is for the
 * reviewer who does not believe the body, and it costs nothing until then.
 */
function trail(evidence: SignalEvidence): string {
  const rows = evidence.steps.map((step) => {
    const detail = step.detail ? ` \`${step.detail}\`` : "";
    return `- \`#${step.i}\` ${step.tool}${detail}${step.failed ? " — failed" : ""}`;
  });

  // The anchor is the last step only when it is itself a tool call; a message
  // anchor gets its own row so the trail visibly ends where the signal does.
  const last = evidence.steps.at(-1);
  if (last && evidence.anchorIndex > last.i) {
    rows.push(`- \`#${evidence.anchorIndex}\` ← this note`);
  }

  const from = clock(evidence.startedAt);
  const to = clock(evidence.endedAt);
  const span = from && to && (from === to ? from : `${from}–${to}`);
  const count = `${evidence.steps.length} step${evidence.steps.length === 1 ? "" : "s"}`;

  return [
    `<details><summary>${line("Session trail", count, span && `${span} UTC`)}</summary>`,
    "",
    rows.join("\n"),
    "</details>",
  ].join("\n");
}

/** One block per signal: a heading to scan, a body to read, a trail to check (§8). */
function section(signal: Signal, pr: PrRef): string {
  const note = `${heading(signal, pr)}\n${signal.body}`;
  return signal.evidence ? `${note}\n\n${trail(signal.evidence)}` : note;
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
export function renderReport({ signals, sessionCount, analysisId, ...pr }: ReportInput): string {
  return [
    HEADING,
    signals.map((signal) => section(signal, pr)).join("\n\n"),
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
