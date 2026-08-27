import { structuredPatch } from "diff";

import type { ContentBlock, ParsedSession, ToolUse, TranscriptRecord } from "isy/types";
import { EDIT_TOOLS } from "isy/parser";
import { detailOf } from "./evidence.js";
import { uiSeverity } from "./serialize.js";
import type { UiSeverity } from "./serialize.js";
import type { Signal } from "./stage2.js";

/**
 * The report page, assembled from what the run already left behind: the signals
 * on the Analysis row and the transcripts on disk (§9). Nothing here calls a
 * model or GitHub — a report is a view over stored data, not a second analysis.
 *
 * The shapes below are the front-end's, spelled out once (`frontend/src/lib/isy.ts`).
 */
export type NodeKind = "message" | "thinking" | "read" | "write" | "exec" | "delegate" | "meta";

export interface FeedNodeData {
  id: string;
  /** Seconds since the first session started. */
  t: number;
  kind: NodeKind;
  label: string;
  hasTrace: boolean;
}

export type FeedItem =
  | ({ type: "node" } & FeedNodeData)
  | { type: "group"; id: string; kind: NodeKind; items: FeedNodeData[]; durationSec?: number }
  | { type: "insight"; id: string; t: number; severity: UiSeverity; body: string; anchorId: string };

export type DiffLineKind = "meta" | "context" | "add" | "del";
export interface DiffLine {
  kind: DiffLineKind;
  /** Where the line sat before the edit. Absent on additions and hunk headers. */
  oldNum?: number;
  /** Where it sits after. Absent on deletions and hunk headers. */
  newNum?: number;
  /** The line itself, with no `+`/`-` marker: `kind` already carries the sign. */
  text: string;
}
export interface UnifiedDiffData {
  file: string;
  lines: DiffLine[];
  /** Lines cut past `MAX_DIFF_LINES`, so the view can say how many. */
  truncated?: number;
}

export interface TranscriptMessageData {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  lines?: number;
  toolName?: string;
  diff?: UnifiedDiffData;
}

export interface FrictionIndex {
  score: number;
  iterations: number;
  durationSec: number;
  tokens: number;
}

export interface ReportViewData {
  analysisId: string;
  sessionId: string;
  startedAt: string;
  pr: { title: string; repo: string; number: number; url: string };
  breadcrumbRepo: string;
  friction: FrictionIndex;
  feed: FeedItem[];
  transcript: TranscriptMessageData[];
}

/** DESIGN_SYSTEM §6 — fourteen event types collapsed into seven groups. */
const KIND_BY_TOOL: Record<string, NodeKind> = {
  Read: "read",
  Grep: "read",
  Glob: "read",
  NotebookRead: "read",
  WebFetch: "read",
  WebSearch: "read",
  Edit: "write",
  Write: "write",
  MultiEdit: "write",
  NotebookEdit: "write",
  Bash: "exec",
  BashOutput: "exec",
  KillShell: "exec",
  Task: "delegate",
  TodoWrite: "meta",
};

/** An unknown tool is bookkeeping until it proves otherwise — never a silent drop. */
function kindOfTool(name: string): NodeKind {
  return KIND_BY_TOOL[name] ?? "meta";
}

/** The call a `tool_use` block stands for. Both carry the same id (`parser.ts`). */
function toolUseOf(
  session: ParsedSession,
  block: ContentBlock,
  useById: Map<string, ToolUse>,
): ToolUse | undefined {
  if (block.type !== "tool_use") return undefined;
  return typeof block.raw.id === "string" ? useById.get(block.raw.id) : undefined;
}

/** COMPONENTS §B — a group is four or more consecutive nodes of one kind. */
const GROUP_MIN = 4;
/** Beyond this the page stops being a page. Trailing nodes are cut, not sampled. */
const MAX_NODES = 2000;
const MAX_CONTENT = 4000;
/** COMPONENTS §I — three lines either side of a change, as `git diff` shows. */
const DIFF_CONTEXT = 3;
/** Unchanged runs are folded away, so this buys a lot more of an edit than it used to. */
const MAX_DIFF_LINES = 80;

function shorten(text: string, limit: number): string {
  const flat = text.trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}

function roleOf(record: TranscriptRecord | undefined): string {
  return (typeof record?.message?.role === "string" ? record.message.role : record?.type) ?? "";
}

/**
 * What a node says it did.
 *
 * Prompts and `thinking` are never quoted (§7.4, §11.1): a message node says
 * that a message happened and the drawer is where the text lives. Tool calls
 * are what the agent *did*, so those carry their argument, exactly as the
 * evidence trail in the pull request comment already does.
 */
function labelOfBlock(block: ContentBlock, record: TranscriptRecord | undefined): string {
  if (block.type === "thinking") return "Thinking";
  return roleOf(record) === "user" ? "User message" : "Assistant message";
}

/** Verbs the reader recognises, for the tools where "Reading" would be a lie. */
const VERB: Record<string, string> = {
  Grep: "Searching for",
  Glob: "Finding",
  WebSearch: "Searching the web for",
  WebFetch: "Fetching",
};

function labelOfTool(use: ToolUse): string {
  const detail = detailOf(use);
  const kind = kindOfTool(use.name);
  const verb = VERB[use.name];
  if (verb) return detail ? `${verb} ${detail}` : use.name;
  if (kind === "read") return detail ? `Reading ${detail}` : `${use.name}`;
  if (kind === "write") return detail ? `Editing ${detail}` : `${use.name}`;
  if (kind === "exec") return detail || use.name;
  if (kind === "delegate") return detail ? `Delegating: ${detail}` : "Delegating to subagent";
  if (use.name === "TodoWrite") return "Updating todo list";
  return detail ? `${use.name} ${detail}` : use.name;
}

function secondsSince(base: number, timestamp: string | undefined): number {
  if (!timestamp) return 0;
  const at = Date.parse(timestamp);
  return Number.isNaN(at) ? 0 : Math.max(0, Math.round((at - base) / 1000));
}

/**
 * One node per content block, in transcript order.
 *
 * `tool_result` blocks produce nothing: a result belongs to the call that asked
 * for it and shows up in the drawer under that call. Subagent work is kept and
 * marked rather than hidden (§14) — the design system has no flag for it, so
 * the label carries the mark.
 */
export function feedNodes(session: ParsedSession, base: number): FeedNodeData[] {
  const useById = new Map(session.toolUses.map((use) => [use.id, use]));

  const nodes: FeedNodeData[] = [];
  for (const [index, block] of session.blocks.entries()) {
    if (block.type !== "tool_use" && block.type !== "text" && block.type !== "thinking") continue;

    const record = session.records[block.recordIndex];
    const use = toolUseOf(session, block, useById);
    if (block.type === "tool_use" && !use) continue;
    // An empty text block is a record artefact, not something the agent did.
    if (block.type === "text" && !block.text?.trim()) continue;

    const label = use ? labelOfTool(use) : labelOfBlock(block, record);
    nodes.push({
      // The transcript message shares this id, which is what lets an insight
      // anchored on a uuid scroll the drawer to the right place (FRONT-BACK D6).
      id: block.uuid ? `${block.uuid}-${index}` : `b${index}`,
      t: secondsSince(base, block.timestamp),
      kind: use ? kindOfTool(use.name) : block.type === "thinking" ? "thinking" : "message",
      label: block.isSidechain ? `Subagent · ${label}` : label,
      // Thinking is the one thing the drawer does not carry (§11.1), so there
      // is nothing behind the node to open.
      hasTrace: block.type !== "thinking",
    });
  }
  return nodes;
}

/** Runs of four or more nodes of one kind collapse; everything else stays a node. */
export function groupNodes(nodes: readonly FeedNodeData[]): FeedItem[] {
  const items: FeedItem[] = [];
  let run: FeedNodeData[] = [];

  const flush = (): void => {
    if (run.length >= GROUP_MIN) {
      const first = run[0]!;
      const last = run[run.length - 1]!;
      items.push({
        type: "group",
        id: `grp-${first.id}`,
        kind: first.kind,
        items: run,
        // No GroupStart/GroupEnd marker exists in a transcript, so the span is
        // the distance between the first and last node in the run.
        durationSec: Math.max(0, last.t - first.t),
      });
    } else {
      for (const node of run) items.push({ type: "node", ...node });
    }
    run = [];
  };

  for (const node of nodes) {
    if (run.length > 0 && run[0]!.kind !== node.kind) flush();
    run.push(node);
  }
  flush();
  return items;
}

/** A tool input value that is only useful when it is a string. */
function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * The pairs of strings one edit tool call changed. `Edit` carries one, `MultiEdit`
 * carries a list, and `Write` carries only the new content — an addition, which
 * is what it is.
 */
function editPairs(use: ToolUse): Array<{ before: string; after: string }> {
  const edits = use.input.edits;
  if (Array.isArray(edits)) {
    return edits
      .map((edit: Record<string, unknown>) => ({
        before: str(edit?.old_string),
        after: str(edit?.new_string),
      }))
      .filter((pair) => pair.before !== "" || pair.after !== "");
  }

  const before = str(use.input.old_string);
  const after = str(use.input.new_string) || str(use.input.content);
  return before === "" && after === "" ? [] : [{ before, after }];
}

/**
 * ponytail: Myers is O(ND), and the two sides of an edit are near-identical by
 * construction, so this only bites on a `Write` of something enormous. Both
 * sides are cut rather than the diff skipped — the output is capped anyway.
 */
const MAX_DIFF_CHARS = 400_000;

function hunksOf(before: string, after: string) {
  const cut = (text: string): string =>
    text.length > MAX_DIFF_CHARS ? text.slice(0, MAX_DIFF_CHARS) : text;
  // File names and headers go unused: the view prints `file` itself, and the
  // `--- / +++` preamble would only repeat it.
  return structuredPatch("a", "b", cut(before), cut(after), "", "", {
    context: DIFF_CONTEXT,
  }).hunks;
}

/**
 * A unified diff for one edit, from the strings the tool was called with.
 *
 * The line numbers are relative to the fragment, not to the file. `Edit` sends
 * the two strings and nothing else, so where they sat in the file is not
 * knowable from the transcript alone.
 *
 * ponytail: absolute numbers need the file's content at the time of the call.
 * Reading it back off an earlier `Read` in the same session would place most of
 * them, at the cost of being wrong whenever it guesses the wrong `Read`.
 */
export function diffOfEdit(use: ToolUse): UnifiedDiffData | undefined {
  const file = typeof use.input.file_path === "string" ? use.input.file_path : undefined;
  if (!file) return undefined;

  const lines: DiffLine[] = [];
  for (const { before, after } of editPairs(use)) {
    for (const hunk of hunksOf(before, after)) {
      lines.push({
        kind: "meta",
        text: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      });
      let oldNum = hunk.oldStart;
      let newNum = hunk.newStart;
      for (const raw of hunk.lines) {
        const text = raw.slice(1);
        // "\ No newline at end of file" is a note about the file, not a line of
        // it, and falls through unprinted.
        if (raw.startsWith("-")) lines.push({ kind: "del", oldNum: oldNum++, text });
        else if (raw.startsWith("+")) lines.push({ kind: "add", newNum: newNum++, text });
        else if (raw.startsWith(" "))
          lines.push({ kind: "context", oldNum: oldNum++, newNum: newNum++, text });
      }
    }
  }

  // An edit that replaced a string with itself has nothing to show.
  if (lines.length === 0) return undefined;

  const dropped = lines.length - MAX_DIFF_LINES;
  return dropped > 0
    ? { file, lines: lines.slice(0, MAX_DIFF_LINES), truncated: dropped }
    : { file, lines };
}

/**
 * The drawer's contents: what a person said, what the agent answered, and what
 * every tool call returned. `thinking` is left out on purpose — it is the most
 * sensitive part of a transcript and the design has no role for it.
 */
export function transcriptMessages(session: ParsedSession): TranscriptMessageData[] {
  const messages: TranscriptMessageData[] = [];
  const useById = new Map(session.toolUses.map((use) => [use.id, use]));

  for (const [index, block] of session.blocks.entries()) {
    const id = block.uuid ? `${block.uuid}-${index}` : `b${index}`;

    if (block.type === "text") {
      const content = block.text?.trim();
      if (!content) continue;
      const record = session.records[block.recordIndex];
      messages.push({
        id,
        role: roleOf(record) === "user" ? "user" : "assistant",
        content: shorten(content, MAX_CONTENT),
      });
      continue;
    }

    const use = toolUseOf(session, block, useById);
    if (!use) continue;

    const output = use.result?.text ?? "";
    messages.push({
      id,
      role: "tool",
      toolName: use.name,
      content: shorten(output || detailOf(use), MAX_CONTENT),
      lines: output ? output.split("\n").length : undefined,
      ...(EDIT_TOOLS.has(use.name) ? { diff: diffOfEdit(use) } : {}),
    });
  }

  return messages;
}

/**
 * How rough the session was, on the 1-10 scale the design reads as
 * CLEAN 1-4 / FRICTION 5-7 / CRITICAL 8-10 (`thresholdOf`).
 *
 * The worst signal picks the band and the count moves within it, which is the
 * only reading of the number that survives being shown next to the badges: a
 * pull request with one critical finding must not print CLEAN.
 *
 * Deliberately blind to how much the agent edited. Volume is not friction —
 * ISY's whole claim is that the signals are what matter — and keeping the score
 * a function of the signals alone is what lets the triage list and the report
 * page show the same number without the list opening a transcript.
 *
 * ponytail: no corpus behind the bands yet; §12 calibrates them once one exists.
 */
const BAND: Record<UiSeverity, { floor: number; ceiling: number }> = {
  critical: { floor: 8, ceiling: 10 },
  friction: { floor: 5, ceiling: 7 },
  assumption: { floor: 3, ceiling: 4 },
};

export function frictionScore(severities: readonly UiSeverity[]): number {
  if (severities.length === 0) return 1;
  const worst = severities.includes("critical")
    ? "critical"
    : severities.includes("friction")
      ? "friction"
      : "assumption";
  const band = BAND[worst];
  return Math.min(band.ceiling, band.floor + severities.length - 1);
}

export function frictionIndex(input: {
  signals: readonly Signal[];
  iterations: number;
  durationSec: number;
  tokens: number;
}): FrictionIndex {
  return {
    score: frictionScore(input.signals.map((signal) => uiSeverity(signal.severity))),
    iterations: input.iterations,
    durationSec: input.durationSec,
    tokens: input.tokens,
  };
}

export interface ReportSource {
  analysisId: string;
  repoFullName: string;
  prNumber: number;
  prTitle: string | null;
  signals: readonly Signal[];
  tokens: number;
  sessions: readonly { id: string; startedAt: Date; endedAt: Date; parsed: ParsedSession }[];
}

/**
 * Everything the report page renders, from an Analysis row and the transcripts
 * of the sessions behind it.
 *
 * Sessions are laid end to end on one timeline: several sessions can feed one
 * pull request (§6.3), and the reader wants one story rather than a tab per
 * upload.
 */
export function buildReportView(source: ReportSource): ReportViewData {
  const sessions = [...source.sessions].sort(
    (a, b) => a.startedAt.getTime() - b.startedAt.getTime(),
  );
  const base = sessions[0]?.startedAt.getTime() ?? Date.now();

  const allNodes = sessions.flatMap((session) => feedNodes(session.parsed, base));
  const nodes = allNodes.slice(0, MAX_NODES);
  const transcript = sessions.flatMap((session) => transcriptMessages(session.parsed));

  // An anchor points at a record uuid; the ids above carry that uuid plus the
  // block position, so the drawer's target is the first block of that record.
  const anchorTarget = new Map<string, string>();
  for (const message of transcript) {
    const uuid = message.id.slice(0, message.id.lastIndexOf("-"));
    if (uuid && !anchorTarget.has(uuid)) anchorTarget.set(uuid, message.id);
  }
  // A record holding only a `tool_result` has no message of its own — the result
  // is rendered under the call that asked for it — but the model may well anchor
  // on it, since that record is where the failure became visible. Point those at
  // the call instead of leaving them with a dead anchor at t=0.
  for (const session of sessions) {
    for (const use of session.parsed.toolUses) {
      const resultUuid = use.result?.uuid;
      const target = use.uuid ? anchorTarget.get(use.uuid) : undefined;
      if (resultUuid && target && !anchorTarget.has(resultUuid)) {
        anchorTarget.set(resultUuid, target);
      }
    }
  }
  // Built from every node, not the `MAX_NODES` the feed renders: the transcript
  // is not truncated, so an anchor past the cut still has a real time and has to
  // sort after the nodes above it rather than at the top of the feed.
  const timeOf = new Map(allNodes.map((node) => [node.id, node.t]));

  const insights: FeedItem[] = source.signals.map((signal, index) => {
    const anchorId = signal.anchor ? (anchorTarget.get(signal.anchor.uuid) ?? "") : "";
    return {
      type: "insight",
      id: `i${index}`,
      t: timeOf.get(anchorId) ?? 0,
      severity: uiSeverity(signal.severity),
      body: signal.body,
      anchorId,
    };
  });

  // Insights sit in the feed at the moment they are about, so the reader sees
  // the finding next to the work that produced it.
  const feed = [...groupNodes(nodes), ...insights].sort((a, b) => {
    const at = a.type === "group" ? (a.items[0]?.t ?? 0) : a.t;
    const bt = b.type === "group" ? (b.items[0]?.t ?? 0) : b.t;
    return at - bt;
  });

  const durationSec = sessions.reduce(
    (total, session) =>
      total + Math.max(0, Math.round((session.endedAt.getTime() - session.startedAt.getTime()) / 1000)),
    0,
  );
  const iterations = sessions.reduce(
    (total, session) => total + session.parsed.meta.editToolUses,
    0,
  );

  const [owner, repo] = source.repoFullName.split("/");
  return {
    analysisId: source.analysisId,
    sessionId: sessions[0]?.parsed.sessionId ?? sessions[0]?.id ?? source.analysisId,
    startedAt: new Date(base).toISOString(),
    pr: {
      title: source.prTitle ?? `#${source.prNumber}`,
      repo: source.repoFullName,
      number: source.prNumber,
      url: `https://github.com/${owner}/${repo}/pull/${source.prNumber}`,
    },
    breadcrumbRepo: repo ?? source.repoFullName,
    friction: frictionIndex({
      signals: source.signals,
      iterations,
      durationSec,
      tokens: source.tokens,
    }),
    feed,
    transcript,
  };
}
