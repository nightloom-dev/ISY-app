import { createHash } from "node:crypto";
import { uiSeverity } from "./serialize.js";
import type { SignalCategory } from "isy/types";
import { SURVIVAL_EXEMPT } from "./gate.js";
import type { SignalEvidence } from "./evidence.js";
import { maskSignals } from "./mask.js";
import type { Signal } from "./stage2.js";
import { clock, day, span } from "./time.js";

/**
 * Trailer that makes the comment findable again when the `PrComment` row is
 * gone. Changing it orphans every comment already published.
 */
export const MARKER = "<!-- isy:report:v1 -->";

const HEADING = "### 🔍 ISY — agent session notes";
const NO_SIGNALS = "No signals in the latest revision. Previous findings were resolved or removed.";
const CLEAN = "Analysed, nothing to note in this revision.";
/** No analysis ran: telling it apart from CLEAN is the point. */
const SWITCHED_OFF =
  "Nothing to note: what the sessions showed is in categories or paths switched off by `.isy.yml` or the author's ISY settings.";
const FAILED =
  "Analysis could not finish on this revision, so this is not a clean result. It runs again on the next push or session upload.";

/** Human-readable names, never the machine keys. */
export const CATEGORY_LABELS: Record<SignalCategory, string> = {
  abandoned_approach: "Abandoned approach",
  unverified_assumption: "Unverified assumption",
  known_gap: "Known gap",
  test_modified_to_pass: "Test weakened to pass",
  external_dependency: "New dependency",
  unverified_fix: "Never run after the change",
  error_suppressed: "Error suppressed",
  destructive_command: "Destructive command",
  user_correction_ignored: "Correction not applied",
  stale_context: "Resumed on stale context",
};

/**
 * What one run did, independent of what it found. How far the analysis got is
 * deliberately not here: the comment is public in someone else's repository,
 * and "stopped at triage" tells every reader how ISY decides without telling
 * the reviewer anything to act on.
 */
export interface RunSummary {
  sessionCount: number;
  analysisId: string;
}

/** Where the report is being posted: everything a link into the code needs. */
export interface PrRef {
  repoFullName: string;
  prNumber: number;
  prHeadSha: string;
}

export interface ReportInput extends PrRef {
  /** Already deduped, thresholded and ordered by the gate. */
  signals: readonly Signal[];
  sessionCount: number;
  analysisId: string;
}

/**
 * The report page is a separate day's work and the first thing on the cut list
 *, so an unset base URL drops the link instead of printing a broken one.
 */
function reportLink(analysisId: string, label = "full report"): string {
  const baseUrl = process.env.PUBLIC_BASE_URL;
  if (!baseUrl) return "";
  return `[${label}](${baseUrl.replace(/\/+$/, "")}/r/${analysisId})`;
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
 * The path as GitHub hashes it: from the repository root, no leading `./`. A
 * backtick or a line break is dropped: the path is printed inside a code span
 * and a fence, and the model read it out of a transcript, so it is not trusted
 * to keep either closed.
 */
function repoPath(file: string): string {
  return file.replace(/[`\r\n]/g, "").replace(/^\.?\/+/, "");
}

/**
 * The file as a link the reviewer can follow: into the diff when the model
 * placed the signal on a line, at the head commit otherwise. A path is what the
 * model read out of a transcript, so it is normalised but never trusted to be
 * in the diff — a link to a file GitHub cannot find lands on the Files tab,
 * which is where the reviewer was going anyway.
 *
 * A path that is still not repository-relative after masking — `~/…`, a drive
 * letter — is one the model invented rather than read: the transcript it was
 * given had every path relative already. GitHub has no such file under any
 * commit, so it is printed rather than linked.
 */
function fileLink(file: string, diffLine: number | null, pr: PrRef): string {
  const path = repoPath(file);
  if (/^(?:~|[\\/]|[A-Za-z]:)/.test(path)) return `\`${path}\``;
  const href =
    diffLine === null
      ? `https://github.com/${pr.repoFullName}/blob/${pr.prHeadSha}/${encodeURI(path).replace(/\(/g, "%28").replace(/\)/g, "%29")}`
      : `https://github.com/${pr.repoFullName}/pull/${pr.prNumber}/files#diff-${fileAnchor(path)}R${diffLine}`;
  return `[\`${path}\`](${href})`;
}

/**
 * The scannable half of a signal: what it is, how sure the model was, and where
 * to look. Severity and confidence are printed because the gate already ranks
 * on them — hiding them leaves the reviewer guessing why a note is here.
 */
function heading(signal: Signal, pr: PrRef): string {
  const file = signal.files[0];
  const more = signal.files.length - 1;

  return line(
    `**${CATEGORY_LABELS[signal.category]}**`,
    // The report page's word for it, so one note is not "high" here and "Critical" there.
    uiSeverity(signal.severity),
    `${Math.round(signal.confidence * 100)}%`,
    file && fileLink(file, signal.diffLine, pr),
    more > 0 && `+${more} file${more === 1 ? "" : "s"}`,
    // Tautological for the categories that are about absence in the first place.
    !signal.survivedToDiff && !SURVIVAL_EXEMPT.has(signal.category) && "not in the diff",
  );
}

/**
 * A pause worth drawing. Tool calls land seconds apart, so a minute is still
 * the agent working; below this a row per gap would break the line it draws.
 */
const GAP_MS = 120_000;

/** How long the agent was away between two steps, as `4m` or `1h20`. */
function pause(from: string | undefined, to: string | undefined): string | undefined {
  if (!from || !to) return undefined;
  const ms = Date.parse(to) - Date.parse(from);
  if (!Number.isFinite(ms) || ms < GAP_MS) return undefined;
  return span(ms);
}

/** Time column, padded so the stem below it stays in one column. */
const TIME_WIDTH = 5;

/**
 * The tool calls behind the note, folded away. Collapsed rather than inline
 * because the comment is scanned rather than read: the trail is for the
 * reviewer who does not believe the body, and it costs nothing until then.
 *
 * Drawn as a preformatted timeline rather than a bullet list. The list version
 * printed a record index per row, and indexes that jump — `#71`, `#73`, `#76` —
 * read as three unrelated calls with holes between them, when they are in fact
 * consecutive tool calls with the agent's own messages in between. The stem
 * column carries the continuity instead, the clipped head and the pauses are
 * drawn where they actually happened, and the index, which the reviewer has
 * nothing to look it up in, is gone.
 */
function trail(evidence: SignalEvidence): string {
  const steps = evidence.steps;
  const width = Math.max(...steps.map((step) => step.tool.length));
  // The anchor is the last step only when it is itself a tool call; a message
  // anchor gets its own row so the trail visibly ends where the signal does.
  const dangling = evidence.anchorIndex > (steps.at(-1)?.i ?? -1);

  const rows: string[] = [];
  const broken = (text: string) => rows.push(`${" ".repeat(TIME_WIDTH)} ⋮ ${text}`);

  if (evidence.omitted > 0) {
    broken(`${evidence.omitted} earlier step${evidence.omitted === 1 ? "" : "s"}`);
  }

  steps.forEach((step, n) => {
    const waited = pause(steps[n - 1]?.at, step.at);
    if (waited) broken(waited);
    const stem = n === steps.length - 1 && !dangling ? "└" : n === 0 && evidence.omitted === 0 ? "┌" : "│";
    const time = (clock(step.at) ?? "").padEnd(TIME_WIDTH);
    const detail = step.detail ? `  ${step.detail}` : "";
    const failed = step.failed ? "  ✗ failed" : "";
    rows.push(`${time} ${stem} ${step.tool.padEnd(width)}${detail}${failed}`.trimEnd());
  });

  if (dangling) rows.push(`${" ".repeat(TIME_WIDTH)} └ ← this note`);

  const from = clock(evidence.startedAt);
  const to = clock(evidence.endedAt);
  const window = from && to && (from === to ? from : `${from}–${to}`);
  const date = day(evidence.startedAt);
  const shown = `${steps.length}${evidence.omitted > 0 ? ` of ${steps.length + evidence.omitted}` : ""}`;
  const count = `${shown} step${steps.length + evidence.omitted === 1 ? "" : "s"}`;

  return [
    `<details><summary>${line("Session trail", count, window && `${date ? `${date} ` : ""}${window} UTC`)}</summary>`,
    "",
    // Four backticks: a step detail is a command line, and a command line can
    // carry a fence of its own.
    "````text",
    rows.join("\n"),
    "````",
    "</details>",
  ].join("\n");
}

/**
 * What the agent that picks the note up should actually do. The body says what
 * happened; a fixing agent needs the next move, and the category is the only
 * field that carries it reliably enough to template on.
 */
const CATEGORY_TASKS: Record<SignalCategory, string> = {
  abandoned_approach:
    "decide whether dropping that approach was right. If the problem it addressed is still open in the shipped code, solve it there or restore the approach.",
  unverified_assumption:
    "check the assumption against the code or a real run instead of trusting it, then fix whichever of the two is wrong.",
  known_gap:
    "close the gap, or record it as an issue or a TODO with an owner so it stops being invisible.",
  test_modified_to_pass:
    "restore the original assertion and make the production code satisfy it. If the assertion really was wrong, say why in the test.",
  external_dependency:
    "justify the dependency — license, maintenance, size — or drop it for existing code in this repository or the standard library.",
  unverified_fix:
    "work out what actually exercises the change — its tests, or the command it belongs to — because nothing ran after the edit.",
  error_suppressed:
    "remove the suppression and handle the error, or narrow it to the one case that is genuinely safe and comment why.",
  destructive_command:
    "check what that command destroyed and whether it must be restored, then make the step guarded or reversible.",
  user_correction_ignored:
    "apply the correction that was given during the session, or state why it should not be applied.",
  stale_context:
    "read the file as it stands now and check the edit still fits it — the branch may have moved or the file may have been changed by hand while the session was paused.",
};

/** Fence runs defused: the prompt is printed inside a fence of its own. */
function plain(text: string): string {
  return text.replace(/`{3,}/g, "'''").trim();
}

/** Where the fixing agent starts reading, as a path rather than a link. */
function where(signal: Signal): string {
  const file = signal.files[0];
  if (!file) return "In this pull request";
  const path = repoPath(file);
  const rest = signal.files.slice(1).map(repoPath);
  const also = rest.length > 0 ? `, also ${rest.join(", ")}` : "";
  const at = signal.diffLine === null ? "" : ` around line ${signal.diffLine}`;
  return `In ${path}${at}${also}`;
}

/**
 * When the flagged step happened, spelled out in UTC. The fixing agent runs
 * days after the session and on another machine, so the time is the only way it
 * can line the note up against `git log` — and a bare clock, or an epoch
 * number, is not something it can do that with.
 */
function when(signal: Signal): string {
  const at = signal.evidence?.endedAt ?? signal.evidence?.startedAt;
  const date = day(at);
  return date ? `, on ${date} at ${clock(at)} UTC` : "";
}

/**
 * The note rewritten as a task, so the reviewer hands it to a coding agent
 * instead of retyping it. Templated from the signal's own fields: the model
 * already spent a call on this pull request, and a category plus a body is
 * enough for an instruction that invents nothing.
 *
 * Self-contained on purpose. The session that earned the note is over by the
 * time anyone reads it, and privacy rules out quoting its prompts or its
 * thinking, so the fixing agent gets a place, a finding and a task rather than
 * a history.
 */
export function agentPromptText(
  signal: Signal,
  pr: Pick<PrRef, "repoFullName" | "prNumber">,
): string {
  // Masked by whoever read the signal — `renderReport` here, `signalsOf` for
  // `isy notes` — because masking every path costs a pass over every field and
  // this function is called once per note inside a render that already did it.
  const absent =
    !signal.survivedToDiff && !SURVIVAL_EXEMPT.has(signal.category)
      ? " The edit never reached the diff, so read it as intent from the session, not as code in the file."
      : "";

  return [
    `${where(signal)}: ISY flagged "${CATEGORY_LABELS[signal.category]}" (${uiSeverity(signal.severity)}, ${Math.round(signal.confidence * 100)}% confidence) in the agent session behind ${pr.repoFullName}#${pr.prNumber}${when(signal)}.`,
    `What the session showed: ${plain(signal.title)} — ${plain(signal.body)}${absent}`,
    `Task: ${CATEGORY_TASKS[signal.category]} Then check it with a real run and report what you changed and what the run said. If the note is wrong, say so instead of editing around it.`,
  ].join("\n\n");
}

/** Collapsed for the same reason as the trail: it costs nothing until wanted. */
function agentPrompt(signal: Signal, pr: PrRef): string {
  return [
    "<details><summary>🤖 Prompt for AI agents</summary>",
    "",
    "````text",
    agentPromptText(signal, pr),
    "````",
    "</details>",
  ].join("\n");
}

/**
 * What a run of text outside code spans must not do: open HTML, a link or an
 * image, or mention anyone. A bare `https://…` or `www.…` is a link too: GitHub
 * autolinks both, so the zero-width space goes into them the way it does after `@`.
 */
function defuse(text: string): string {
  return text
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\[/g, "\\[")
    .replace(/@(?=\w)/g, "@&#8203;")
    .replace(/:\/\//g, ":&#8203;//")
    // No `\b` before it: GitHub autolinks `www.` after `_` too, and `_` is a word character.
    .replace(/(www)\./gi, "$1&#8203;.");
}

/**
 * Model-written prose made inert before it goes out under the App's name. The
 * model wrote it from a transcript, and a transcript carries whatever the agent
 * read — a fetched page, an issue body — so the text is untrusted: raw HTML (an
 * unclosed `<!--` hides every note after it and the report link), links, images
 * and @mentions are defused. Code spans are kept, since nothing in them renders;
 * they are found the way CommonMark finds them, or a span GitHub does not see
 * would let its content through raw.
 */
export function inert(text: string): string {
  // One paragraph, no fence, and no backslash that could make GitHub read a
  // backtick or a bracket differently from how it is read here.
  const flat = text
    .replace(/\s*\n\s*/g, " ")
    .replace(/`{3,}/g, "``")
    .replace(/\\+(?=[`<>[@])/g, "")
    .trim();
  let out = "";
  let at = 0;
  for (let open = flat.indexOf("`"); open !== -1; open = flat.indexOf("`", at)) {
    const run = /^`+/.exec(flat.slice(open))![0];
    // A span closes on the next run of exactly as many backticks.
    const close = new RegExp(`(?<!\`)\`{${run.length}}(?!\`)`, "g");
    close.lastIndex = open + run.length;
    const end = close.exec(flat);
    out += defuse(flat.slice(at, open));
    const stop = end ? end.index + run.length : open + run.length;
    out += flat.slice(open, stop);
    at = stop;
  }
  out += defuse(flat.slice(at));
  // A leading marker would turn the line into a heading, a list, a rule or a fence.
  return /^(?:[#=+*|_~-]|\d+[.)])/.test(out) ? `&#8203;${out}` : out;
}

/** One block per signal: a heading to scan, a body to read, a trail to check, a task to hand off. */
function section(signal: Signal, pr: PrRef): string {
  const parts = [`${heading(signal, pr)}\n${inert(signal.body)}`];
  if (signal.evidence) parts.push(trail(signal.evidence));
  parts.push(agentPrompt(signal, pr));
  return parts.join("\n\n");
}

function footer(lead?: string): string {
  // The empty report has no lead line, and a blank one would render as a gap.
  return ["---", lead, MARKER].filter(Boolean).join("\n");
}

/** Sticky body posted once sessions match, before the cascade runs. */
const STARTED = "Analysis in progress —";

/** Whether a sticky body is the one `renderStarted` writes. */
export function isStarted(body: string): boolean {
  return body.includes(STARTED);
}

export function renderStarted(
  sessionCount: number,
  long?: { parts: number; minutes: number },
): string {
  const n = sessionCount === 1 ? "1 session" : `${sessionCount} sessions`;
  const lines = [HEADING, `${STARTED} ${n} matched.`];
  // A run read in parts is the one wait long enough to look stuck.
  if (long) {
    const [what, it] = sessionCount === 1 ? ["a very big session", "it"] : ["very big sessions", "them"];
    lines.push(
      `You uploaded ${what}, so ISY reads ${it} in ${long.parts} parts. ` +
        `This may take up to ${long.minutes} minutes, please be patient.`,
    );
  }
  return [...lines, footer()].join("\n\n");
}

/**
 * Sticky body after the last attempt failed. It must not read like a clean run:
 * "nothing above the threshold" on a pull request nobody analysed is a pass a
 * reviewer merges on. No session count when the worker died on the run: what
 * it had matched died with it (`queue.ts:closeAbandoned`).
 */
export function renderFailed({ sessionCount, analysisId }: { sessionCount?: number; analysisId: string }): string {
  const n = sessionCount === 1 ? "1 session" : `${sessionCount} sessions`;
  const matched = sessionCount !== undefined && `${n} matched`;
  return [HEADING, FAILED, footer(line(matched, reportLink(analysisId)))].join("\n\n");
}

/**
 * How many notes make a pull request worth opening the timeline for, on their
 * own. Below this the comment is short enough to read where it stands.
 */
const PROMOTE_AT = 3;

/**
 * The report link, raised out of the footer. A critical note or a stack of
 * them is exactly the case where the comment stops being the whole story — the
 * reviewer wants the session behind it — and the footer is the least-read line
 * in a GitHub comment. Rendered as an alert so it survives being scrolled past.
 *
 * Nothing when the run found little, and nothing when there is no page to link:
 * a callout whose whole payload is a missing URL is worse than no callout.
 */
function callout(signals: readonly Signal[], analysisId: string): string | undefined {
  const link = reportLink(analysisId, "Open the full report");
  if (!link) return undefined;

  const high = signals.filter((signal) => signal.severity === "high").length;
  if (high === 0 && signals.length < PROMOTE_AT) return undefined;

  const one = signals.length === 1;
  const what =
    high === 0
      ? `${signals.length} notes on this pull request`
      : one
        ? "This note is critical"
        : high === signals.length
          ? `All ${high} notes are critical`
          : `${high} of these ${signals.length} notes ${high === 1 ? "is" : "are"} critical`;

  return [
    // CAUTION renders red, WARNING amber: the same gap the severities describe.
    `> [!${high > 0 ? "CAUTION" : "WARNING"}]`,
    `> ${what}. The session behind ${one ? "it" : "them"} is on the timeline. ${link}`,
  ].join("\n");
}

/**
 * GitHub refuses a comment body over 65,536 characters, every time, so a run
 * with many long notes would fail its retries and leave no comment at all.
 */
const MAX_COMMENT_CHARS = 60_000;

/** The comment body for a pull request the gate cleared for publication. */
export function renderReport({ signals: stored, sessionCount, analysisId, ...pr }: ReportInput): string {
  // The last gate before GitHub. Everything published here was masked when it
  // was stored; a comment re-rendered from an older analysis was not.
  const signals = maskSignals(stored);
  const sections = signals.map((signal) => section(signal, pr));
  const render = (shown: number) =>
    [
      HEADING,
      callout(signals, analysisId),
      sections.slice(0, shown).join("\n\n"),
      shown < sections.length && `${sections.length - shown} more in the full report.`,
      footer(line(sessionsPhrase(sessionCount), reportLink(analysisId))),
    ]
      .filter(Boolean)
      .join("\n\n");
  let shown = sections.length;
  while (shown > 1 && render(shown).length > MAX_COMMENT_CHARS) shown--;
  return render(shown);
}

/**
 * The comment for a run that found nothing worth publishing. Updated rather
 * than deleted: deletion breaks the links in the PR timeline.
 *
 * The lead line is what makes a clean pull request distinguishable from one
 * ISY never looked at — the run is on the record even when the report is
 * empty. A pull request with no sessions at all still gets no comment: that
 * silence is the product decision, and the caller keeps it.
 *
 * `hadSignals` picks the wording: retiring findings that were published before
 * is a different message from a run that never had any. Why a run had nothing
 * to say is not: every reason reads the same line, so the comment never tells
 * the repository how the analysis decided.
 */
export function renderNoSignals({
  sessionCount,
  analysisId,
  hadSignals,
  switchedOff = false,
}: RunSummary & { hadSignals: boolean; switchedOff?: boolean }): string {
  return [
    HEADING,
    hadSignals ? NO_SIGNALS : switchedOff ? SWITCHED_OFF : CLEAN,
    footer(line(sessionsPhrase(sessionCount), reportLink(analysisId))),
  ].join("\n\n");
}
