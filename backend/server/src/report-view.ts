import { createHash } from "node:crypto";

import { structuredPatch } from "diff";

import type { ContentBlock, ParsedSession, ToolUse, TranscriptRecord } from "isy/types";
import { EDIT_TOOLS } from "isy/parser";
import { detailOf } from "./evidence.js";
import type { Verdict } from "./history.js";
import { uiAgent, uiModel, uiPrTitle, uiSeverity } from "./serialize.js";
import type { UiAgent, UiSeverity } from "./serialize.js";
import type { Signal } from "./stage2.js";

/**
 * The report page, assembled from what the run already left behind: the signals
 * on the Analysis row and the transcripts on disk. Nothing here calls a model
 * or GitHub — a report is a view over stored data, not a second analysis.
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
  /** What the call was about — a file basename. Runs are cut on it. */
  target?: string;
  /** The path the label shortened. Absent when the label already shows it whole. */
  path?: string;
  /** Reasoning and assistant prose: a run swallows these instead of listing them. */
  quiet?: boolean;
  /** Identical calls folded into this one. Absent when nothing folded. */
  repeat?: number;
  /** Thinking and prose folded into this row. Absent when nothing folded. */
  absorbed?: number;
}

export type FeedItem =
  | ({ type: "node" } & FeedNodeData)
  | {
      type: "group";
      id: string;
      kind: NodeKind;
      items: FeedNodeData[];
      durationSec?: number;
      /** `Edited core.py`. Absent when the run has no single object to name. */
      label?: string;
      /** Thinking and prose the run swallowed, so the header can say how much. */
      absorbed?: number;
    }
  | { type: "insight"; id: string; t: number; severity: UiSeverity; body: string; anchorId: string }
  | PauseItem;

/**
 * A silence long enough that the agent was not working through it.
 *
 * The section's clock counts active time, so the silence is taken out of every
 * `t` after it (`extractPauses`) and shown as a row instead. What the row says
 * is wall time — the only thing about a pause the section's own clock cannot.
 */
export interface PauseItem {
  type: "pause";
  id: string;
  /** Where the silence starts, on the section's active clock. */
  t: number;
  /** How long it lasted, in wall seconds. */
  gapSec: number;
  /** ISO of the moment work resumed. Printed when the pause crossed a day. */
  resumedAt: string;
  /** The silence crossed a calendar day (UTC). Absent when it did not. */
  dayBreak?: boolean;
}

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

/** One line of a file the agent read. No `kind`: nothing here changed. */
export interface CodeLine {
  num: number;
  text: string;
}
export interface CodeBlockData {
  file: string;
  lines: CodeLine[];
  /** Lines cut past `MAX_CODE_LINES`, so the view can say how many. */
  truncated?: number;
}

export interface TranscriptMessageData {
  id: string;
  /**
   * The section it belongs to, 1-based like `ReportSession.index`: the
   * transcript is one list across sessions, and a resumed or forked session
   * repeats its parent's record ids, so the id alone can land in the wrong one.
   */
  session?: number;
  role: "user" | "assistant" | "tool";
  content: string;
  lines?: number;
  toolName?: string;
  diff?: UnifiedDiffData;
  /** What a `Bash` call was asked to run, kept apart from what it printed. */
  command?: string;
  /** The call ended in an error. Only ever set on tool messages. */
  failed?: boolean;
  /** What a `Read` returned, as code rather than as output text. */
  code?: CodeBlockData;
}

export interface FrictionIndex {
  score: number;
  iterations: number;
  durationSec: number;
  tokens: number;
}

/**
 * One section of the report: a session, with its own clock.
 *
 * Several sessions can feed one pull request, and laying them end to end
 * on a single scale made a day-long pause read as one prolonged run. Each
 * section restarts at `+00:00` and says whose work it is.
 */
export interface ReportSession {
  /** The agent's own session id — what the drawer prints above the transcript. */
  id: string;
  /** 1-based, in start order: `Session 2`. */
  index: number;
  /** ISO of the first node. The header prints the date: sessions can be days apart. */
  startedAt: string;
  /**
   * Time the agent was working: the upload's own clock with every pause past
   * `PAUSE_SEC` taken out. A session left open over a weekend lasted an hour.
   */
  durationSec: number;
  /** `t` of the last node, so the closing row can say when the work stopped. */
  endedAtSec: number;
  agent: UiAgent;
  /** Read off the transcript, not the database. Absent when it records none. */
  model?: string;
  items: FeedItem[];
}

export interface ReportViewData {
  analysisId: string;
  pr: { title: string; repo: string; number: number; url: string };
  breadcrumbRepo: string;
  /** Null without a verdict: no signals would print the clean band. */
  friction: FrictionIndex | null;
  /** What stopped a run that reached no verdict. */
  noVerdict: Verdict | null;
  sessions: ReportSession[];
  transcript: TranscriptMessageData[];
}

/** Fourteen event types collapsed into the seven groups the page draws. */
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
  // Claude Code 2.1's names for the same calls: `Agent` was `Task`, and
  // `TaskOutput`/`TaskStop` took over from `BashOutput`/`KillShell`.
  PowerShell: "exec",
  TaskOutput: "exec",
  TaskStop: "exec",
  LSP: "read",
  Task: "delegate",
  Agent: "delegate",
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

/** A group is three or more consecutive nodes of one run. */
const GROUP_MIN = 3;
/**
 * A pause this long ends a run. Without it two unrelated passes over one file,
 * an hour apart, read as a single "edited core.py (63 minutes)".
 */
const GAP_SEC = 90;

/**
 * A silence this long is the agent leaving rather than thinking. Same number as
 * `PAUSE_MS` in the client's `stale_context` detector: one idea, one threshold.
 */
const PAUSE_SEC = 30 * 60;

/** What a finished run of work is called, once it is behind the reader. */
const VERB_PAST: Record<NodeKind, string> = {
  read: "Explored",
  write: "Edited",
  exec: "Ran",
  delegate: "Delegated on",
  meta: "Tracked",
  thinking: "Reasoned about",
  message: "Discussed",
};

/** Which member names the run: the edit outranks the reads that led to it. */
const KIND_RANK: Record<NodeKind, number> = {
  write: 5,
  delegate: 4,
  exec: 3,
  read: 2,
  meta: 1,
  thinking: 0,
  message: 0,
};

/**
 * The object of the call, as the reader would name it: the file, not the path.
 *
 * ponytail: file tools only. A shell command's first token is the instrument
 * (`grep`, `python`), not the object, and sniffing paths out of an arbitrary
 * command line is guesswork — so `exec` keeps grouping by kind, as before.
 */
const TARGET_KEYS = ["file_path", "notebook_path", "path"];

function targetOf(use: ToolUse): string | undefined {
  for (const key of TARGET_KEYS) {
    const value = use.input[key];
    if (typeof value !== "string" || value.length === 0) continue;
    const base = lastParts(value, 1)[0];
    if (base) return base;
  }
  return undefined;
}

/**
 * The last parts of a path, walked from its end. A transcript can name a path of
 * millions of slashes: a regex takes hours over one, and `split` makes a part of each.
 */
function lastParts(path: string, most: number): string[] {
  const isSeparator = (at: number) => path.charCodeAt(at) === 47 || path.charCodeAt(at) === 92;
  const parts: string[] = [];
  let end = path.length;
  while (end > 0 && parts.length < most) {
    while (end > 0 && isSeparator(end - 1)) end -= 1;
    let start = end;
    while (start > 0 && !isSeparator(start - 1)) start -= 1;
    if (start < end) parts.unshift(path.slice(start, end));
    end = start;
  }
  return parts;
}

/**
 * Beyond this the page stops being a page. Rows, not nodes: a run of forty
 * calls is one row and the reasoning it swallowed is none, so a budget spent
 * before `groupNodes` charged the page for what it never renders — and the
 * sections past the cut came out empty while the page was nowhere near full.
 */
const MAX_ROWS = 2000;
const MAX_CONTENT = 4000;
/** Three lines either side of a change, as `git diff` shows. */
const DIFF_CONTEXT = 3;
/** Unchanged runs are folded away, so this buys a lot more of an edit than it used to. */
const MAX_DIFF_LINES = 80;
/**
 * A read has no hunks to fold, so the whole head of the file lands in the
 * drawer. Higher than `MAX_DIFF_LINES` because there is nothing to skip to:
 * the reader is looking at what the agent looked at, from the top.
 */
const MAX_CODE_LINES = 200;

/** The lines a split would make, without making them: a result can hold more than the heap does. */
function lineCount(text: string): number {
  let count = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) count++;
  return count;
}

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
 * Prompts and `thinking` are never quoted: a message node says that a
 * message happened and the drawer is where the text lives. Tool calls are
 * what the agent *did*, so those carry their argument, exactly as the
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

/** Bookkeeping whose tool name is the harness's word rather than the reader's. */
const NAMED: Record<string, string> = {
  TodoWrite: "Updating todo list",
  TaskCreate: "Adding a task",
  TaskUpdate: "Updating a task",
  TaskList: "Checking the task list",
  TaskGet: "Checking a task",
  // Codex asking the person at the terminal. The question is left out of the
  // label, the way a message's text is.
  request_user_input: "Asking the user",
  request_user_input_async: "Asking the user",
};

/**
 * A path as the reader would say it.
 *
 * Everything under the working directory arrives relative already — masking
 * made it so on the way out of storage, and the working directory itself
 * came through as `.`. So a path still absolute here is somewhere else: `/etc`,
 * another checkout. The last two segments keep enough to tell two `core.py`
 * apart, with the cut marked so nobody reads it as a real path.
 */
function shortPath(value: string): string {
  if (!/^([/\\]|[a-zA-Z]:)/.test(value)) return value;
  const parts = lastParts(value, 3);
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : `/${parts.join("/")}`;
}

/** The path argument, when the call has one and is not a shell command. */
function pathOf(use: ToolUse): string | undefined {
  if (typeof use.input.command === "string") return undefined;
  for (const key of TARGET_KEYS) {
    const value = use.input[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

function labelOfTool(use: ToolUse): string {
  const path = pathOf(use);
  const detail = path ? shortPath(path) : detailOf(use);
  const kind = kindOfTool(use.name);
  const verb = VERB[use.name];
  if (verb) return detail ? `${verb} ${detail}` : use.name;
  if (kind === "read") return detail ? `Reading ${detail}` : `${use.name}`;
  if (kind === "write") return detail ? `Editing ${detail}` : `${use.name}`;
  if (kind === "exec") return detail || use.name;
  if (kind === "delegate") return detail ? `Delegating: ${detail}` : "Delegating to subagent";
  const named = NAMED[use.name];
  if (named) return named;
  return detail ? `${use.name} ${detail}` : use.name;
}

/**
 * What a block is, for telling a second copy of a moment from a second moment.
 *
 * A call is its tool-use id: every adapter carries over the id the CLI issued
 * (`agents/*-records.ts`), and no two calls share one. A message is its words
 * at its millisecond. `undefined` means the block has nothing that could
 * identify it — a `tool_result`, or a record that arrived without a clock —
 * and is never treated as a copy of anything.
 */
function identityOf(block: ContentBlock): string | undefined {
  if (block.type === "tool_use") {
    return typeof block.raw.id === "string" ? `use:${block.raw.id}` : undefined;
  }
  if (block.type !== "text" && block.type !== "thinking") return undefined;
  if (!block.timestamp || !block.text) return undefined;

  // Hashed rather than kept: a transcript is tens of megabytes, and holding a
  // second copy of every message to key a Set on is most of that again.
  const digest = createHash("sha1").update(block.text).digest("base64");
  return `${block.type}:${block.isSidechain ? "side" : "main"}:${block.timestamp}:${digest}`;
}

/**
 * Whether a record is part of the conversation itself. The harness writes its
 * own context in as `user` records — skill bodies, system reminders, the
 * summary a compaction leaves — and files stored before the client learned to
 * strip them still carry the requests it sent, CLAUDE.md and memory included.
 * None of it is something the developer or the agent said.
 */
function isConversation(record: TranscriptRecord | undefined): boolean {
  return (
    (record?.type === "user" || record?.type === "assistant") &&
    record.isMeta !== true &&
    record.isCompactSummary !== true
  );
}

/**
 * The session's blocks with every moment appearing once, each keeping the
 * position it holds in the transcript.
 *
 * A transcript can carry the same moment twice, and none of the ways it
 * happens are ISY's to prevent: an agent that writes a turn both as it streams
 * and again when it lands in its context, a rewind whose discarded branch is
 * grafted back into the file (`agents/kimi-records.ts`), a session file handed
 * a copy of its own history when it was resumed. The upload path cannot fix it
 * either — it is byte-faithful by design, and the server stores what it was
 * sent — so the view is where a duplicate has to stop, or the feed tells the
 * reader the agent did the work twice.
 *
 * Not fixed in the parser: it is deliberately one record per line, and the
 * record indices it hands out are what a `commits` mark counts against
 * (`routes/sessions.ts`), so dropping one there would move a session's history
 * out from under its commits. The index kept here is the original one, so the
 * ids built from it — which the drawer's anchors are — are the same ids whether
 * or not anything was dropped.
 */
export function distinctBlocks(session: ParsedSession): { block: ContentBlock; index: number }[] {
  const seen = new Set<string>();
  const kept: { block: ContentBlock; index: number }[] = [];

  for (const [index, block] of session.blocks.entries()) {
    if (!isConversation(session.records[block.recordIndex])) continue;
    const identity = identityOf(block);
    if (identity !== undefined) {
      if (seen.has(identity)) continue;
      seen.add(identity);
    }
    kept.push({ block, index });
  }

  return kept;
}

/**
 * Seconds from the origin the caller passes in, negative included: a block that
 * sits before it is a fact about the origin being provisional, not about the
 * block. Nothing when the record carried no usable time.
 */
function secondsSince(base: number, timestamp: string | undefined): number | undefined {
  if (!timestamp) return undefined;
  const at = Date.parse(timestamp);
  return Number.isNaN(at) ? undefined : Math.round((at - base) / 1000);
}

/**
 * One node per content block, in transcript order.
 *
 * `tool_result` blocks produce nothing: a result belongs to the call that asked
 * for it and shows up in the drawer under that call. Subagent work is kept and
 * marked rather than hidden — the design system has no flag for it, so
 * the label carries the mark.
 *
 * `ends` collects when each node's work finished — a tool's result timestamp,
 * which every agent's transcript carries once its adapter is done with it. Only
 * `extractPauses` wants it, and a node ships to the browser as it stands, so it
 * is handed back on the side rather than hung on the node.
 *
 * A moment the transcript recorded twice gets one node (`distinctBlocks`).
 */
export function feedNodes(
  session: ParsedSession,
  base: number,
  ends?: Map<string, number>,
): FeedNodeData[] {
  const useById = new Map(session.toolUses.map((use) => [use.id, use]));

  const nodes: FeedNodeData[] = [];
  // A record with no timestamp keeps the time of the one before it: the feed is
  // in transcript order, and a missing clock must not throw the node to the top.
  let last = 0;
  for (const { block, index } of distinctBlocks(session)) {
    if (block.type !== "tool_use" && block.type !== "text" && block.type !== "thinking") continue;

    const record = session.records[block.recordIndex];
    const use = toolUseOf(session, block, useById);
    if (block.type === "tool_use" && !use) continue;
    // An empty text block is a record artefact, not something the agent did.
    if (block.type === "text" && !block.text?.trim()) continue;

    const id = block.uuid ? `${block.uuid}-${index}` : `b${index}`;
    const label = use ? labelOfTool(use) : labelOfBlock(block, record);
    // The label trades the machine's path for the reader's. The whole one is
    // still worth a hover, so it rides along whenever the label cut something.
    const path = use ? pathOf(use) : undefined;
    const t = (last = secondsSince(base, block.timestamp) ?? last);
    // A call that is still running when the transcript ends has no result, and
    // then the only end we can claim is where it started.
    if (ends) ends.set(id, Math.max(t, secondsSince(base, use?.result?.timestamp) ?? t));

    nodes.push({
      // The transcript message shares this id, which is what lets an insight
      // anchored on a uuid scroll the drawer to the right place.
      id,
      t,
      kind: use ? kindOfTool(use.name) : block.type === "thinking" ? "thinking" : "message",
      label: block.isSidechain ? `Subagent · ${label}` : label,
      // Thinking is the one thing the drawer does not carry, so there
      // is nothing behind the node to open.
      hasTrace: block.type !== "thinking",
      target: use ? targetOf(use) : undefined,
      path: path && !label.includes(path) ? path : undefined,
      // Neither reasoning nor assistant prose is ever quoted, so a row
      // for one carries no information a run header cannot carry as a count.
      // A user turn is the opposite: it is where the work changed direction.
      quiet: !use && (block.type === "thinking" || roleOf(record) !== "user") ? true : undefined,
    });
  }
  return nodes;
}

/** The calendar day a moment falls on, in the zone the whole report speaks (UTC). */
function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Takes the long silences out of a session's clock, in place, and hands them
 * back as rows.
 *
 * One session can span days — three commits with a night between them is still
 * one upload — and on wall time everything after the first night reads as
 * `+31:02:11`, which tells the reader nothing about how long the work took.
 * So every silence past `PAUSE_SEC` is subtracted from the nodes after it, and
 * what remains on the scale is time the agent was actually working.
 *
 * The silence is measured from where the last work *ended* (`ends`), not from
 * where it started. The interval between two starts holds two different things
 * — the tool running, and then nobody there — and taking the whole interval out
 * charged the pause for work that really happened: a `npm test` that ran forty
 * minutes came back as `40m inactive`, and the row after a pause repeated the
 * timestamp of the row before it.
 *
 * `base` is wall time at `t = 0`: the nodes are already rebased on their first
 * act, and a pause has to name the moment work resumed in real time.
 *
 * `resumed` maps the node that comes back after a pause to that pause. On the
 * active clock a pause shares its `t` with the work that resumed, so neither
 * the run boundary nor the row's place in the feed can be read off the clock:
 * both are read off this map instead.
 */
export function extractPauses(
  nodes: FeedNodeData[],
  base: number,
  ends?: ReadonlyMap<string, number>,
): { pauses: PauseItem[]; resumed: Map<string, PauseItem> } {
  const pauses: PauseItem[] = [];
  const resumed = new Map<string, PauseItem>();
  let skipped = 0;
  /** Wall seconds at which everything above this node had finished. */
  let done: number | undefined;

  for (const node of nodes) {
    const wall = node.t;
    if (done !== undefined && wall - done >= PAUSE_SEC) {
      const from = base + done * 1000;
      const to = base + wall * 1000;
      const pause: PauseItem = {
        type: "pause",
        id: `pause-${node.id}`,
        t: done - skipped,
        gapSec: wall - done,
        resumedAt: new Date(to).toISOString(),
        // A two-hour break and coming back the next morning are different
        // things, and only the calendar can tell them apart.
        dayBreak: dayOf(from) !== dayOf(to) || undefined,
      };
      pauses.push(pause);
      resumed.set(node.id, pause);
      skipped += wall - done;
    }
    // Calls can overlap — a subagent's work lands between a call and its result
    // — so what matters is the latest end so far, not this node's own.
    done = Math.max(done ?? wall, ends?.get(node.id) ?? wall, wall);
    node.t = wall - skipped;
  }
  return { pauses, resumed };
}

/** Consecutive calls with the same label are one act, however often it repeated. */
function collapseRepeats(nodes: readonly FeedNodeData[]): FeedNodeData[] {
  const out: FeedNodeData[] = [];
  for (const node of nodes) {
    const prev = out[out.length - 1];
    if (prev && prev.kind === node.kind && prev.label === node.label) {
      prev.repeat = (prev.repeat ?? 1) + 1;
      continue;
    }
    out.push({ ...node });
  }
  return out;
}

/**
 * Runs of three or more nodes collapse; everything else stays a node.
 *
 * A run is what the agent was busy with, not what tool it happened to reach
 * for: reading a file and then editing it is one act on one object, while
 * reading two different files is two. So the object decides the boundary where
 * there is one, the kind decides it where there is not, and a long pause or a
 * user turn ends it either way.
 */
const isTurn = (node: FeedNodeData): boolean => !node.quiet && node.kind === "message";

export function groupNodes(
  nodes: readonly FeedNodeData[],
  resumed: ReadonlySet<string> = new Set(),
): FeedItem[] {
  const items: FeedItem[] = [];
  let run: FeedNodeData[] = [];
  /** The last real action in the run: what the next node has to have in common. */
  let prev: FeedNodeData | undefined;

  const flush = (): void => {
    if (run.length > 0) {
      const first = run[0]!;
      const last = run[run.length - 1]!;
      const acts = run.filter((node) => !node.quiet);
      // A run of nothing but reasoning still has to show as something, so it
      // keeps its own nodes and falls back to the plural label.
      const shown = collapseRepeats(acts.length > 0 ? acts : run);
      const absorbed = run.length - shown.reduce((total, node) => total + (node.repeat ?? 1), 0);

      if (shown.length === 1 && acts.length > 0 && run.length > 1) {
        // Everything the run did was one act, repeated or thought about. A
        // panel holding a single row would cost a click and hide nothing, so
        // the row carries the counts itself.
        items.push({ type: "node", ...shown[0]!, absorbed: absorbed || undefined });
      } else if (run.length >= GROUP_MIN) {
        const kind = shown.reduce((best, node) =>
          KIND_RANK[node.kind] > KIND_RANK[best.kind] ? node : best,
        ).kind;
        const targets = new Set(shown.map((node) => node.target).filter(Boolean));
        items.push({
          type: "group",
          id: `grp-${first.id}`,
          kind,
          // One object names itself; several are counted. A run with none —
          // shell commands — has nothing to name, and the front end falls back
          // to the plural of its kind.
          label:
            targets.size === 1
              ? `${VERB_PAST[kind]} ${[...targets][0]}`
              : targets.size > 1
                ? `${VERB_PAST[kind]} ${targets.size} files`
                : undefined,
          items: shown,
          absorbed,
          // No GroupStart/GroupEnd marker exists in a transcript, so the span is
          // the distance between the first and last node in the run.
          durationSec: Math.max(0, last.t - first.t),
        });
      } else {
        for (const node of run) items.push({ type: "node", ...node });
      }
    }
    run = [];
    prev = undefined;
  };

  const joins = (node: FeedNodeData): boolean => {
    const last = run[run.length - 1];
    if (!last) return true;
    if (node.t - last.t > GAP_SEC) return false;
    // The clock skipped this one's pause, so the gap it should have broken on
    // no longer shows up as time (`extractPauses`).
    if (resumed.has(node.id)) return false;
    // A user turn is where the work changed direction: it stands alone, and
    // nothing that follows it is part of what came before.
    if (isTurn(node) || (prev && isTurn(prev))) return false;
    // Reasoning and prose belong to whatever the run is already about. With no
    // action to belong to they are the run, and then kind still decides.
    if (node.quiet) return prev !== undefined || run[0]!.kind === node.kind;
    if (!prev) return true;
    // Same object, or same thing being done: either one continues the act. An
    // edit to the file just read belongs with the read, and a sweep through ten
    // files is still one sweep.
    if (prev.target && node.target && prev.target === node.target) return true;
    return prev.kind === node.kind;
  };

  for (const node of nodes) {
    if (!joins(node)) flush();
    run.push(node);
    if (!node.quiet) prev = node;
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

/** Both sides are cut rather than the diff skipped: the output is capped anyway. */
const MAX_DIFF_CHARS = 400_000;

/**
 * ponytail: what one report page spends on diffs, in the library's worst case
 * for an edit, (changes + 1) x (lines + changes), at about 30 ns each on the
 * event loop. Counted rather than timed, because the page's bytes are its ETag.
 * The heaviest of 1635 real transcripts spends under 40 thousand. Past this an
 * edit prints whole, correct but not the shortest; off the event loop a page
 * could afford more.
 */
const DIFF_WORK = 25_000_000;

/**
 * All of one side gone and all of the other new: what the library prints for
 * sides with nothing in common, at the cost of reading them once.
 */
function wholeSides(before: string, after: string) {
  const side = (text: string, mark: string): string[] =>
    text === ""
      ? []
      : (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n").map((line) => mark + line);
  const removed = side(before, "-");
  const added = side(after, "+");
  return {
    oldStart: 1,
    oldLines: removed.length,
    newStart: 1,
    newLines: added.length,
    lines: removed.concat(added),
  };
}

function hunksOf(before: string, after: string, budget: { left: number }) {
  const cut = (text: string): string =>
    text.length > MAX_DIFF_CHARS ? text.slice(0, MAX_DIFF_CHARS) : text;
  const from = cut(before);
  const to = cut(after);
  if (from === to) return [];

  // With a side empty, as in a `Write`, there is nothing to compare or to spend.
  if (from !== "" && to !== "" && budget.left > 0) {
    const lines = lineCount(from) + lineCount(to);
    // Either term of the worst case can reach what is left, so each is held
    // under it: an edit that stops overspends at most twofold.
    const most = Math.floor(Math.min(budget.left / (lines + 1), Math.sqrt(budget.left)));
    // File names and headers go unused: the view prints `file` itself, and the
    // `--- / +++` preamble would only repeat it.
    const patch = structuredPatch("a", "b", from, to, "", "", {
      context: DIFF_CONTEXT,
      maxEditLength: most,
    });
    const changes = patch
      ? patch.hunks
          .flatMap((hunk) => hunk.lines)
          .filter((line) => line.startsWith("-") || line.startsWith("+")).length
      : most;
    budget.left -= (changes + 1) * (lines + changes);
    if (patch) return patch.hunks;
  }
  return [wholeSides(from, to)];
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
export function diffOfEdit(use: ToolUse, budget = { left: DIFF_WORK }): UnifiedDiffData | undefined {
  const file = typeof use.input.file_path === "string" ? use.input.file_path : undefined;
  if (!file) return undefined;

  const lines: DiffLine[] = [];
  for (const { before, after } of editPairs(use)) {
    for (const hunk of hunksOf(before, after, budget)) {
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
 * A `Read` result carries the agent's own gutter — `cat -n` style on Claude
 * Code, `123→` on the others — which would print twice under a view that has a
 * gutter of its own, and which the highlighter would tokenize as part of the
 * code. Stripped only when most lines carry it: one stray `12→` inside a file
 * is a line of that file, not a gutter.
 */
const NUMBERED = /^\s*(\d+)[\t→]/;

function codeLines(text: string): { lines: CodeLine[]; total: number } {
  // Walked, not split: a read can hold millions of short lines, which outgrow
  // the heap one object each, and all but the head of them are only counted. A
  // file read to its end has no line after its last newline.
  const head: string[] = [];
  let total = 0;
  let numbered = 0;
  for (let from = 0, end = 0; from < text.length; from = end + 1) {
    end = text.indexOf("\n", from);
    if (end === -1) end = text.length;
    const line = text.slice(from, end);
    total += 1;
    if (NUMBERED.test(line)) numbered += 1;
    if (head.length < MAX_CODE_LINES) head.push(line);
  }
  if (numbered <= total / 2) {
    return { lines: head.map((text, i) => ({ num: i + 1, text })), total };
  }

  let last = 0;
  const lines = head.map((line) => {
    const hit = NUMBERED.exec(line);
    // A line without the gutter — a wrapped one, or a notice the tool appended
    // — follows the one above it rather than restarting the count.
    last = hit ? Number(hit[1]) : last + 1;
    return { num: last, text: hit ? line.slice(hit[0].length) : line };
  });
  return { lines, total };
}

/**
 * What a `Read` returned, as code.
 *
 * `fileContent` is preferred over the result text: the parser only sets it for
 * a whole-file read, and it is the content without the tool's own framing.
 */
export function codeOfRead(use: ToolUse): CodeBlockData | undefined {
  const file = typeof use.input.file_path === "string" ? use.input.file_path : undefined;
  if (!file) return undefined;

  const text = use.result?.fileContent ?? use.result?.text ?? "";
  if (text.trim().length === 0) return undefined;

  const { lines, total } = codeLines(text);
  const dropped = total - MAX_CODE_LINES;
  return dropped > 0 ? { file, lines, truncated: dropped } : { file, lines };
}

/**
 * Stands in for what the developer typed. The drawer is behind the link in the
 * pull request comment, which carries no permission check, and prompts are
 * never quoted back anywhere in the product — the privacy page says so.
 */
const PROMPT_NOT_SHOWN = "Prompt not shown: ISY never quotes what you typed.";

/** A denied call's result ends with the reason the developer typed. */
const TYPED_REASON = /(the user said:)[\s\S]*/i;

/** Claude Code's own wrappers round a result too big to keep inline or a call it refused: markup, not output. */
const HARNESS_WRAPPER = /\n?<\/?(?:persisted-output|tool_use_error)>\n?/g;

/**
 * The drawer's contents: that a person spoke, what the agent answered, and
 * what every tool call returned. `thinking` is left out on purpose — it is the
 * most sensitive part of a transcript and the design has no role for it.
 */
export function transcriptMessages(
  session: ParsedSession,
  budget = { left: DIFF_WORK },
): TranscriptMessageData[] {
  const messages: TranscriptMessageData[] = [];
  const useById = new Map(session.toolUses.map((use) => [use.id, use]));

  // The same list the feed walks, so a row and the message it opens keep the
  // same id — and a moment the transcript recorded twice is one message here
  // too, not two.
  for (const { block, index } of distinctBlocks(session)) {
    const id = block.uuid ? `${block.uuid}-${index}` : `b${index}`;

    if (block.type === "text") {
      const content = block.text?.trim();
      if (!content) continue;
      const user = roleOf(session.records[block.recordIndex]) === "user";
      messages.push({
        id,
        role: user ? "user" : "assistant",
        content: user ? PROMPT_NOT_SHOWN : shorten(content, MAX_CONTENT),
      });
      continue;
    }

    const use = toolUseOf(session, block, useById);
    if (!use) continue;

    // The answers to a question the agent asked are the developer's own words.
    const output =
      use.name === "AskUserQuestion" || use.name.startsWith("request_user_input")
        ? PROMPT_NOT_SHOWN
        : (use.result?.text ?? "").replace(TYPED_REASON, "$1 (not shown)").replace(HARNESS_WRAPPER, "");
    const failed = use.result?.isError === true;
    // Any shell, not just `Bash`: 2.1 runs PowerShell on Windows, and its feed
    // label already shows the command the drawer would otherwise leave out.
    const command =
      kindOfTool(use.name) === "exec" && typeof use.input.command === "string" ? use.input.command : undefined;
    // A failed read has an error message where the file would be, and that
    // belongs in the output rather than in a block pretending to be code.
    const code = use.name === "Read" && !failed ? codeOfRead(use) : undefined;

    messages.push({
      id,
      role: "tool",
      toolName: use.name,
      // `command` and `code` now carry the call's own input, so the `detailOf`
      // fallback is left only to the tools that have neither and printed
      // nothing — otherwise a silent `Bash` would show its command twice.
      content: code ? "" : shorten(output || (command ? "" : detailOf(use)), MAX_CONTENT),
      lines: output ? lineCount(output) : undefined,
      ...(EDIT_TOOLS.has(use.name) ? { diff: diffOfEdit(use, budget) } : {}),
      ...(command ? { command: shorten(command, MAX_CONTENT) } : {}),
      ...(code ? { code } : {}),
      ...(failed ? { failed } : {}),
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
 * ponytail: no corpus behind the bands yet; they get calibrated once one exists.
 */
const BAND: Record<UiSeverity, { floor: number; ceiling: number }> = {
  critical: { floor: 8, ceiling: 10 },
  friction: { floor: 5, ceiling: 7 },
  assumption: { floor: 3, ceiling: 4 },
};

/**
 * The ceiling of the CLEAN band: the floor of `friction`, so a run is clean
 * while nothing above an assumption came back. Assumptions are notes, not
 * findings, and the card already prints them green (`thresholdOf`, front end) —
 * a lower ceiling put those pull requests under the flagged tab wearing a CLEAN
 * band. Named rather than spelled at the call sites: the bands get recalibrated
 * one day, and "the dashboard hides quiet pull requests" has to survive it.
 */
export const CLEAN_CEILING = 5;

/** A run worth nobody's attention: no friction, no critical.*/
export function isClean(score: number): boolean {
  return score < CLEAN_CEILING;
}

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
  noVerdict?: Verdict;
  sessions: readonly {
    id: string;
    claudeSessionId: string;
    agent: string | null;
    startedAt: Date;
    endedAt: Date;
    /** Absent when the transcript could not be read: the section stays, empty. */
    parsed?: ParsedSession;
  }[];
}

/**
 * The session's own model, as a person names it (`serialize.ts:uiModel`).
 * There is no column for it and no need for one — the records carry it, and a
 * report is the only place that asks. A subagent can run on another model, so
 * the session's own records go first, and Claude Code stamps the messages it
 * makes up itself — an interrupted turn, an API error — `<synthetic>`, which
 * names no model at all.
 */
function modelOf(session: ParsedSession): string | undefined {
  let delegated: string | undefined;
  for (const record of session.records) {
    const model = record.message?.model;
    if (typeof model !== "string" || model.length === 0 || model === "<synthetic>") continue;
    if (record.isSidechain !== true) return uiModel(model);
    delegated ??= model;
  }
  return delegated === undefined ? undefined : uiModel(delegated);
}

/**
 * Everything the report page renders, from an Analysis row and the transcripts
 * of the sessions behind it.
 *
 * Sessions are laid end to end on one timeline: several sessions can feed one
 * pull request, and the reader wants one story rather than a tab per
 * upload.
 */
export function buildReportView(source: ReportSource): ReportViewData {
  const ordered = [...source.sessions].sort(
    (a, b) => a.startedAt.getTime() - b.startedAt.getTime(),
  );

  // An anchor points at a record uuid; the ids below carry that uuid plus the
  // block position, so the drawer's target is the first block of that record.
  // Which session the uuid came from is kept too: that is the section the
  // insight belongs in, since a signal is about the work that produced it.
  const transcript: TranscriptMessageData[] = [];
  const anchorTarget = new Map<string, { id: string; session: number }>();
  const diffs = { left: DIFF_WORK };
  for (const [index, session] of ordered.entries()) {
    if (!session.parsed) continue;
    const messages = transcriptMessages(session.parsed, diffs);
    for (const message of messages) {
      const uuid = message.id.slice(0, message.id.lastIndexOf("-"));
      if (uuid && !anchorTarget.has(uuid)) anchorTarget.set(uuid, { id: message.id, session: index });
    }
    // A record holding only a `tool_result` has no message of its own — the
    // result is rendered under the call that asked for it — but the model may
    // well anchor on it, since that record is where the failure became visible.
    // Point those at the call instead of leaving them with a dead anchor at t=0.
    for (const use of session.parsed.toolUses) {
      const resultUuid = use.result?.uuid;
      const target = use.uuid ? anchorTarget.get(use.uuid) : undefined;
      if (resultUuid && target && !anchorTarget.has(resultUuid)) {
        anchorTarget.set(resultUuid, target);
      }
    }
    for (const message of messages) message.session = index + 1;
    transcript.push(...messages);
  }

  // An unanchored signal — `unverified_assumption` and the rest of the prose
  // ones — has no moment of its own, so it opens the first section.
  const signals = source.signals.map((signal, index) => {
    const target = signal.anchor ? anchorTarget.get(signal.anchor.uuid) : undefined;
    return {
      id: `i${index}`,
      session: target?.session ?? 0,
      anchorId: target?.id ?? "",
      severity: uiSeverity(signal.severity),
      body: signal.body,
    };
  });

  // The page's budget, not each section's: five sessions must not buy five
  // times the rows. Spent in order, so it is the tail that is cut — but every
  // section keeps `floor` of it, because a section showing its notes over an
  // empty rail reads as a broken clock rather than as a page that ran out.
  let budget = MAX_ROWS;
  const floor = Math.floor(MAX_ROWS / Math.max(1, ordered.length));
  const sessions: ReportSession[] = ordered.map((session, index) => {
    const ends = new Map<string, number>();
    const nodes = session.parsed
      ? feedNodes(session.parsed, session.startedAt.getTime(), ends)
      : [];
    // Zero on the scale is the first node the section shows, not the session's
    // recorded start. Those are different moments: the upload's `startedAt` is
    // the first record in the file, and ahead of the first act sit hook
    // injections and other bookkeeping the feed never renders — a section that
    // opens at +04:48 reads as if something were missing. The base above is only
    // provisional, and a node can sit either side of it, so it is re-measured.
    const firstAct = nodes.reduce((min, node) => Math.min(min, node.t), Infinity);
    const shift = Number.isFinite(firstAct) ? firstAct : 0;
    for (const node of nodes) node.t -= shift;
    for (const [id, end] of ends) ends.set(id, end - shift);

    // Wall time from here on is only the pauses' business: the scale, the
    // section's duration and the Friction Index all count active seconds.
    const startedAt = session.startedAt.getTime() + shift * 1000;
    const { pauses, resumed } = extractPauses(nodes, startedAt, ends);
    const pausedSec = pauses.reduce((total, pause) => total + pause.gapSec, 0);
    const pausedIds = new Set(resumed.keys());

    // Built from every node, not the ones the budget affords: the transcript is
    // not truncated, so an anchor past the cut still has a real time and has to
    // sort after the nodes above it rather than at the top of the section.
    const timeOf = new Map(nodes.map((node) => [node.id, node.t]));

    // Grouped first, then cut: the budget counts the rows the reader gets, and
    // the sections below still need theirs, so this one spends everything the
    // floor does not owe them.
    const rows = groupNodes(nodes, pausedIds);
    const owed = floor * (ordered.length - index - 1);
    const shown = rows.slice(0, Math.max(floor, budget - owed));
    budget = Math.max(0, budget - shown.length);

    // Insights sit in the section at the moment they are about, so the reader
    // sees the finding next to the work that produced it.
    const sorted: FeedItem[] = [
      ...shown,
      ...signals
        .filter((signal) => signal.session === index)
        .map((signal): FeedItem => ({
          type: "insight",
          id: signal.id,
          t: timeOf.get(signal.anchorId) ?? 0,
          severity: signal.severity,
          body: signal.body,
          anchorId: signal.anchorId,
        })),
    ].sort((a, b) => {
      const at = a.type === "group" ? (a.items[0]?.t ?? 0) : a.t;
      const bt = b.type === "group" ? (b.items[0]?.t ?? 0) : b.t;
      return at - bt;
    });

    // A pause is placed, not sorted: it shares its `t` with the work that came
    // back, so the clock cannot say which side of it the row belongs on. It
    // goes in front of that work — which also drops the pauses past the
    // budget's cut, since the work they lead into is not in the section.
    const items: FeedItem[] = [];
    for (const item of sorted) {
      const lead =
        item.type === "node" ? item.id : item.type === "group" ? item.items[0]?.id : undefined;
      const pause = lead ? resumed.get(lead) : undefined;
      if (pause) items.push(pause);
      items.push(item);
    }

    return {
      id: session.claudeSessionId || session.parsed?.sessionId || session.id,
      index: index + 1,
      startedAt: new Date(startedAt).toISOString(),
      durationSec: Math.max(
        0,
        Math.round((session.endedAt.getTime() - session.startedAt.getTime()) / 1000) - pausedSec,
      ),
      endedAtSec: nodes.reduce((last, node) => Math.max(last, node.t), 0),
      agent: uiAgent(session.agent),
      model: session.parsed ? modelOf(session.parsed) : undefined,
      items,
    };
  });

  // Active time, since that is what a section already reports: a pull request
  // whose sessions sat open overnight did not take fourteen hours of work.
  const durationSec = sessions.reduce((total, session) => total + session.durationSec, 0);
  // Counted by id, not by row: a transcript that recorded a call twice
  // (`distinctBlocks`) must not report the agent as having worked twice as hard.
  const iterations = ordered.reduce(
    (total, session) =>
      total + new Set((session.parsed?.toolUses ?? []).map((use) => use.id)).size,
    0,
  );

  const [owner, repo] = source.repoFullName.split("/");
  return {
    analysisId: source.analysisId,
    pr: {
      title: uiPrTitle(source.prTitle),
      repo: source.repoFullName,
      number: source.prNumber,
      url: `https://github.com/${owner}/${repo}/pull/${source.prNumber}`,
    },
    breadcrumbRepo: repo ?? source.repoFullName,
    friction: source.noVerdict
      ? null
      : frictionIndex({
          signals: source.signals,
          iterations,
          durationSec,
          tokens: source.tokens,
        }),
    noVerdict: source.noVerdict ?? null,
    sessions,
    transcript,
  };
}
