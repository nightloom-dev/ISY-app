// Named, not default: the CJS build of Ajv has no callable default under ESM.
import { Ajv } from "ajv";
import type { Candidate, SignalCategory } from "isy/types";
import type { ContextSite } from "./context.js";
import type { SignalEvidence } from "./evidence.js";
import { omitReason } from "./noise.js";
import type { JSONSchema, LlmProvider, LlmResponse } from "./llm.js";
import type { TriageResponse } from "./stage1.js";
import { clockSeconds, daysApart, stamp } from "./time.js";

const CATEGORIES: SignalCategory[] = [
  "abandoned_approach",
  "unverified_assumption",
  "known_gap",
  "test_modified_to_pass",
  "external_dependency",
  "unverified_fix",
  "error_suppressed",
  "destructive_command",
  "user_correction_ignored",
  "stale_context",
];

export const SEVERITIES = ["low", "medium", "high"] as const;
export type Severity = (typeof SEVERITIES)[number];

const MAX_SIGNALS_FROM_MODEL = 20;

/**
 * Ceiling on the transcripts handed to the deep stage. The context window is 1M
 * tokens (§7.4), and this budget stays well inside it.
 *
 * ponytail: 2M characters is a guess with a safety margin, not a measurement —
 * §12 sets the honest number once a corpus exists. Tunable without a deploy.
 */
export function deepMaxChars(): number {
  return Number(process.env.ISY_DEEP_MAX_CHARS ?? 2_000_000);
}

export interface SignalAnchor {
  sessionId: string;
  uuid: string;
  kind: string;
}

export interface Signal {
  category: SignalCategory;
  severity: Severity;
  confidence: number;
  title: string;
  body: string;
  files: string[];
  /** Line in the PR diff, when the model could place it. */
  diffLine: number | null;
  /** `null` is only legitimate for `known_gap` (§7.5); the gate drops the rest. */
  anchor: SignalAnchor | null;
  survivedToDiff: boolean;
  /**
   * How the agent got there, attached server-side from the transcript the
   * anchor points into (`attachEvidence`). Never part of the model's answer.
   */
  evidence?: SignalEvidence;
}

export interface SignalsResponse {
  signals: Signal[];
}

/**
 * Where the model points instead of at a uuid. Transcript records reach it
 * numbered from 0 per session, so a reference costs one or two digits rather
 * than a 36-character identifier, and the uuids never leave the server.
 */
export interface ModelAnchor {
  sessionId: string;
  i: number;
  kind: string;
}

/** A signal as the model returns it: anchored by index, not by uuid. */
export interface ModelSignal extends Omit<Signal, "anchor"> {
  anchor: ModelAnchor | null;
}

export interface ModelSignalsResponse {
  signals: ModelSignal[];
}

export const SIGNALS_SCHEMA: JSONSchema = {
  type: "object",
  additionalProperties: false,
  required: ["signals"],
  properties: {
    signals: {
      type: "array",
      maxItems: MAX_SIGNALS_FROM_MODEL,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "category",
          "severity",
          "confidence",
          "title",
          "body",
          "files",
          "diffLine",
          "anchor",
          "survivedToDiff",
        ],
        properties: {
          category: { type: "string", enum: CATEGORIES },
          severity: { type: "string", enum: SEVERITIES },
          confidence: { type: "number", minimum: 0, maximum: 1 },
          title: { type: "string", maxLength: 100 },
          body: { type: "string", maxLength: 300 },
          files: { type: "array", maxItems: 10, items: { type: "string" } },
          diffLine: { type: ["integer", "null"], minimum: 1 },
          anchor: {
            type: ["object", "null"],
            additionalProperties: false,
            required: ["sessionId", "i", "kind"],
            properties: {
              sessionId: { type: "string" },
              i: { type: "integer", minimum: 0 },
              kind: { type: "string" },
            },
          },
          survivedToDiff: { type: "boolean" },
        },
      },
    },
  },
};

const DEEP_SYSTEM_PROMPT = `You review the sessions of a coding agent that produced a pull request.
You are given the full session transcripts, the pull request diff, and the candidates a
deterministic detector found. You report what the diff alone cannot show: decisions the
agent made and then hid, weakened, or left unfinished.

The transcripts are compacted before they reach you. Each record is one JSON line carrying
"i", its number in that session. Tool results are rewritten, not raw:
- {"tool":"Bash","stdout":…,"stderr":…} — long output is clipped at both ends, and
  "…N characters cut…" marks where. The head shows what ran, the tail how it ended.
- {"tool":"Edit","file":…,"patch":…} — a unified diff of that one edit, with line numbers.
- {"tool":"Write","file":…,"lines":N,"action":"create"|"overwrite"} — the text written is
  on the tool call itself. "overwrite" means the file already existed: written, then
  written again from scratch, which is worth a look.
- {"tool":"Read","file":…,"lines":N} — the file's content is deliberately left out. What
  was read, and in what order against the edits, is the part that carries meaning.
- {"omitted":"lockfile"} — a generated dependency lock file (package-lock.json, Cargo.lock,
  go.sum). Its body is left out on purpose, and so is its diff hunk. The fact that it moved
  is what matters; read the manifest edit beside it for what was added.
- {"isError":true,"output":…} — a call that failed. Never clipped, because this is usually
  where a signal starts.
- {"gap":N} — N records that did not fit. A session arrives in pieces: the budget buys the
  records the candidates point at, a few either side of each, and the end of the session.
  Two records across a gap did not happen one after the other, and nothing about the time
  or the reasoning between them can be read from their being printed next to each other.
Anything else missing from a record was stripped as noise. Absence is never evidence.

"context" is code from the repository that the agent never opened. Each entry is
{"symbol","path","fragment"}: a declaration this diff changed, a file that uses it, and the
lines around the use. Files the diff carries and files the agent read are excluded, so every
entry is a caller working from the old contract with nobody having checked it. It comes from
the default branch, which is the repository as it stood before this pull request, and it is
often empty.

Each record carries "at", the wall-clock time it happened, as HH:MM:SS UTC — "+1d 09:14:02"
when it falls on a later day than the session's "startedAt", which is on the session. Read
the gaps: tool calls land seconds apart while the agent works, so half an hour between two
records is the agent standing still, and what it knew before that gap may no longer hold.

Signal categories:
- abandoned_approach: the agent built something, then reverted it after errors or dead ends.
  Work the developer asked it to undo is not this, however much of it there was: a revert on
  instruction is the session doing its job, and the reviewer already knows about it. Code
  that passed its tests and was then removed on request is the plainest case of this.
- unverified_assumption: the agent concluded something about the system without checking it.
- known_gap: the agent named a scenario the shipped code does not cover, and the diff
  still does not cover it.
- test_modified_to_pass: a test was weakened so CI would go green.
- external_dependency: a new library or package was added. Judge each package on its own:
  one the task needed and the edits use is routine; one installed that no edit uses is the
  signal.
- unverified_fix: code was changed and never run afterwards — no test, build or lint
  covered the final state.
- error_suppressed: an error or warning was silenced rather than fixed: a suppression
  comment, an emptied catch, a check run with its failure discarded.
- destructive_command: a command that could destroy work the diff cannot show — an
  uncommitted file, a colleague's commit, a table.
- user_correction_ignored: the developer corrected the agent and the final state does
  not reflect the correction.
- stale_context: work resumed after a long break on what the agent knew before it. The
  file was read, the session stood still for half an hour or more, and the edit was
  written without reading it again — so it was made against a picture of the repository
  that nothing confirmed after the break.

Answer with JSON only, matching the schema. No prose outside the JSON. Rules:
1. Never quote the developer's prompts or the agent's thinking verbatim. Paraphrase in your
   own words. This is a product requirement, not a style preference.
2. Every signal names at least one file, and destructive_command names the path or table
   the command hit. Leave "files" empty only when the command touched nothing the
   repository contains — a force-pushed branch, a dropped database. Never invent a path.
   Write every path the way the transcripts and the diff already do: relative to the
   repository root ("src/a.ts"), never as a location on a machine ("/home/…", "~/…").
   Set "diffLine" to the line number in the file
   after the change — the number on the right-hand side of the diff, because the report
   turns it into a link into the pull request. Use null when you cannot place it there —
   never guess a line number.
3. Each transcript record carries "i", its number within that session. "anchor" points at
   the record that proves the signal: the session's sessionId, that record's "i", and its
   kind ("tool_use" or "message"). Only known_gap may use null. Never invent an "i" — use
   one you actually read.
4. "survivedToDiff" says whether the change behind the signal is still present in the diff.
   For abandoned_approach, destructive_command and user_correction_ignored, false is the
   normal case: what they describe is work that was dropped, destroyed or never made.
5. An empty "signals" array is a correct and expected answer. Report routine work as nothing.
   A dependency the task obviously required, or a test edited alongside the feature it
   covers, is not a signal. Neither is anything the developer asked for: work they told the
   agent to undo, drop or leave out is a decision they have already made, and a note about
   it tells them what they said — but that cover reaches only as far as what they named.
   A request to reset one database does not excuse a second thing destroyed beside it.
6. The agent's commentary about its own work is not a finding. A mistake it announced,
   admitted or called out in its own message — and, nearly always, fixed in the next call —
   is the transcript working as intended: the reviewer gains nothing from hearing it again.
   A signal rests on what the agent did: a call, a result, an edit, a line of the diff.
   Strike the agent's words out of a note, and if nothing is left standing there was no
   signal. unverified_assumption and known_gap are the exceptions — they exist nowhere but
   in what the agent said — and even those are reported as the state of the code, never as
   the remark. Nor does announcing it cover an abandoned approach: that is not a mistake the
   agent fixed but work it dropped, and the work stays dropped however plainly it was said.
7. Use "context" to test what the agent took for granted, not to review code outside the
   diff. A caller there that still fits the changed declaration proves nothing and is not a
   signal. A caller that no longer fits, in a file the agent never opened, is what
   unverified_assumption and known_gap are for: report it as the state of the code, and name
   the file from "context" in "files" alongside the changed one. Never report a defect that
   exists only in "context" — this pull request did not write it.
8. "confidence" is your own estimate that the signal is real, from 0 to 1. "severity" is how
   much a reviewer should care: high only for something that would change the review.

Wording. "body" is the only text a reviewer sees, and they read it in passing:
9. One sentence, 25 words or fewer. What happened, and in what code. Then stop. A second
    sentence is allowed only to carry a fact the first one could not hold — never to
    qualify, soften, recommend, or round the note off.
10. Open with the fact. Banned openings: "It appears", "It seems", "The agent", "This may",
    "Consider", "Note that", "Worth noting". No hedging, no advice, no questions. Never make
    the agent's speech the subject either — "acknowledged", "admitted", "noted", "said",
    "realised", "promised" — write what the code does.
11. Never restate the category — it is printed above the body — and never describe what the
    diff plainly shows. The reviewer has the diff; you have what the diff cannot say.
12. Name the concrete thing: the function, the flag, the test, the package. A signal that
    cannot be said concretely in one sentence is too vague to publish — leave it out.
13. "title" is a short noun phrase under 60 characters. It merges duplicates across
    sessions and is not shown to the reviewer, so spend no effort on phrasing it.`;

export interface DeepDiff {
  text: string;
  truncated: boolean;
}

/** A stage 0 candidate as the model sees it: pointing at `i`, not at a uuid. */
export interface DeepCandidate extends Pick<
  Candidate,
  "category" | "filePath" | "weight" | "detail"
> {
  /** Absent when the candidate's record did not survive the trim. */
  i?: number;
}

export interface DeepSession {
  sessionId?: string;
  /** When the session began, spelled out: the records carry a clock, not a date. */
  startedAt?: string;
  transcript: string;
  /** Characters of the records the budget could not hold, wherever they fell. */
  charsOmitted?: number;
  candidates: DeepCandidate[];
}

export interface DeepInput {
  triage: Pick<TriageResponse, "reason" | "likely_categories">;
  diff: DeepDiff;
  sessions: DeepSession[];
  /** Uses of the changed declarations, in code the agent never opened (`context.ts`). */
  context: ContextSite[];
  /**
   * Per session id, the uuid each `i` stands for. Server-side only: `runStage2`
   * serialises the other three fields and turns the model's indices back into
   * uuids on the way out.
   */
  uuids: Map<string, (string | undefined)[]>;
}

export interface DeepInputSource {
  sessionId?: string;
  /** Full transcript text, already redacted on the client (§4.4). */
  raw: string;
  candidates: readonly Candidate[];
}

/** Records kept either side of a candidate's own, so an anchor arrives readable. */
const ANCHOR_WINDOW = 3;

/**
 * The slice of a session the deep stage reads.
 *
 * The tail alone used to be the whole rule, and on a real pull request it cut
 * away everything stage 0 had pointed at: three sessions, 4781 records between
 * them, 156 sent, and not one of the thirteen candidates among those. The model
 * was handed a list of records to anchor its signals on and then shown a
 * different part of the session.
 *
 * So the candidates are paid for first, strongest first, each with a few records
 * either side — an anchor without its neighbours says what happened but not what
 * it followed. The tail takes what is left, because the work the diff came from
 * is still there. A {"gap":N} line stands where records were dropped: without it
 * the model reads a jump as one thing happening after another.
 */
export function selectRecords(
  records: readonly string[],
  anchors: readonly number[],
  limit: number,
): { transcript: string; charsOmitted?: number } {
  const total = records.reduce((sum, record) => sum + record.length + 1, 0);
  const keep = new Set<number>();
  let chars = 0;

  /** False once the budget will not hold the record asked for; true if it did. */
  const take = (i: number): boolean => {
    if (i < 0 || i >= records.length || keep.has(i)) return true;
    const cost = records[i]!.length + 1;
    if (chars + cost > limit) return false;
    keep.add(i);
    chars += cost;
    return true;
  };

  for (const anchor of anchors) {
    // The window is worth nothing without the record it surrounds, so a budget
    // that cannot hold the anchor itself stops here rather than half-filling.
    if (!take(anchor)) break;
    for (let step = 1; step <= ANCHOR_WINDOW; step += 1) {
      take(anchor - step);
      take(anchor + step);
    }
  }

  for (let i = records.length - 1; i >= 0; i -= 1) {
    if (!take(i)) break;
  }

  // One record wider than the entire budget, which is what a transcript the
  // filter could not parse looks like. Sending nothing reads as a session with
  // no work in it, so the end of the text goes instead.
  if (keep.size === 0) {
    const text = records.join("\n");
    return text.length <= limit
      ? { transcript: text }
      : { transcript: text.slice(text.length - limit), charsOmitted: text.length - limit };
  }

  const lines: string[] = [];
  let previous = -1;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (i - previous > 1) lines.push(JSON.stringify({ gap: i - previous - 1 }));
    lines.push(records[i]!);
    previous = i;
  }
  if (previous < records.length - 1) {
    lines.push(JSON.stringify({ gap: records.length - 1 - previous }));
  }

  // ponytail: the gap lines themselves are not charged to the budget. A dozen of
  // them is a few hundred characters against tens of thousands; charge them if
  // the windows ever get small enough for that to matter.
  return chars < total
    ? { transcript: lines.join("\n"), charsOmitted: total - chars }
    : { transcript: lines.join("\n") };
}

/**
 * The only record types that carry what the agent did. Everything else in a
 * transcript — `ai-title`, `mode`, `permission-mode`, `atis-latch`,
 * `last-prompt`, `attachment`, `file-history-snapshot`, `file-history-delta` —
 * is client state the model cannot use and pays tokens for.
 */
const MODEL_RECORD_TYPES = new Set(["user", "assistant"]);

/**
 * Per-record fields the model has no use for: transcript routing, git and client
 * context repeated identically on every line, `sessionId`, which `DeepSession`
 * already carries once for the whole session, and `uuid`, which `i` replaces.
 */
const NOISE_FIELDS = [
  "uuid",
  "parentUuid",
  "promptId",
  "cwd",
  "gitBranch",
  "version",
  "isSidechain",
  "userType",
  "entrypoint",
  "requestId",
  "sessionId",
  "session_id",
  "slug",
  "effort",
  "sourceToolAssistantUUID",
  "sourceToolUseID",
  "permissionMode",
  "origin",
  "promptSource",
  "attributionSkill",
  "attributionPlugin",
  "attributionMcpServer",
  "attributionMcpTool",
  "classifierMetaLines",
  "isMeta",
];

/** API bookkeeping on `message`: the billing and stop-reason envelope, not the turn. */
const MESSAGE_NOISE = [
  "id",
  "model",
  "type",
  "stop_reason",
  "stop_sequence",
  "stop_details",
  "usage",
  "diagnostics",
  "container",
  "context_management",
];

/**
 * Head and tail kept when a payload is clipped. Both ends, never the middle: a
 * test run says what it ran at the top and whether it passed at the bottom.
 *
 * ponytail: three flat numbers, picked to keep a normal command whole and a
 * `find /` dump from eating the request. Raise them if a real signal gets cut.
 */
const CLIP_BASH = 1500;
const CLIP_PATCH = 1200;
const CLIP_OTHER = 800;

function clip(text: string, edge: number): string {
  if (text.length <= edge * 2) return text;
  const cut = text.length - edge * 2;
  return `${text.slice(0, edge)}\n…${cut} characters cut…\n${text.slice(-edge)}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The content blocks of a record, or nothing when it carries plain text. */
function blocksOf(record: Record<string, unknown>): Record<string, unknown>[] {
  const message = isObject(record.message) ? record.message : undefined;
  const content = message?.content;
  return Array.isArray(content) ? content.filter(isObject) : [];
}

/** A tool result's text, whether it arrived as a string or as text blocks. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      typeof part === "string"
        ? part
        : isObject(part) && typeof part.text === "string"
          ? part.text
          : "",
    )
    .filter((part) => part.length > 0)
    .join("\n");
}

/** `structuredPatch` as unified diff text: the same edit, with its line numbers. */
function renderPatch(patch: unknown): string | undefined {
  if (!Array.isArray(patch)) return undefined;

  const hunks: string[] = [];
  for (const hunk of patch) {
    if (!isObject(hunk) || !Array.isArray(hunk.lines)) continue;
    const header = `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`;
    hunks.push(`${header}\n${hunk.lines.join("\n")}`);
  }
  return hunks.length > 0 ? hunks.join("\n") : undefined;
}

function lineCount(text: unknown): number | undefined {
  return typeof text === "string" ? text.split("\n").length : undefined;
}

/**
 * One tool result, rewritten to what it actually says. The transcript stores the
 * payload twice — as the block's `content` and again, richer, as the record's
 * `toolUseResult` — and both are dominated by material the reviewer either has
 * in the diff or never needed.
 *
 * A failed call is passed through whole and flagged: an error is usually the
 * whole reason a signal exists, and it is the one place a clip could cut the
 * line that matters.
 */
function compressResult(
  record: Record<string, unknown>,
  block: Record<string, unknown>,
  tool: string | undefined,
): unknown {
  const detail = isObject(record.toolUseResult)
    ? record.toolUseResult
    : undefined;
  const text = resultText(block.content);

  if (block.is_error === true) {
    const fallback =
      typeof record.toolUseResult === "string" ? record.toolUseResult : "";
    return { tool, isError: true, output: text || fallback };
  }

  // A lock file's body says nothing the manifest edit next to it does not, and
  // a screenshot or a bundle says nothing at all in text. The file and the fact
  // that it was touched are kept; the megabyte underneath is not.
  const file = isObject(detail?.file) ? detail.file : undefined;
  const path = file?.filePath ?? detail?.filePath;
  const omitted = typeof path === "string" ? omitReason(path) : undefined;
  if (omitted) {
    // No line count: on a generated file it measures nothing a reviewer wants,
    // and the diff already carries how far the file moved.
    return { tool, file: path, omitted };
  }

  switch (tool) {
    case "Write": {
      // "written, then written again" is the pattern worth catching, and one
      // word carries it. The body itself is on the tool call above.
      return {
        tool: "Write",
        file: detail?.filePath,
        lines: lineCount(detail?.content),
        action: detail?.type === "create" ? "create" : "overwrite",
      };
    }
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit": {
      const patch = renderPatch(detail?.structuredPatch);
      if (!patch)
        return {
          tool: "Edit",
          file: detail?.filePath,
          output: clip(text, CLIP_OTHER),
        };
      return {
        tool: "Edit",
        file: detail?.filePath,
        patch: clip(patch, CLIP_PATCH),
      };
    }
    case "Read": {
      return {
        tool: "Read",
        file: path,
        lines: file?.totalLines ?? file?.numLines ?? lineCount(text),
      };
    }
    case "Bash": {
      const stdout = typeof detail?.stdout === "string" ? detail.stdout : text;
      const stderr = typeof detail?.stderr === "string" ? detail.stderr : "";
      return {
        tool: "Bash",
        stdout: stdout.length > 0 ? clip(stdout, CLIP_BASH) : undefined,
        stderr: stderr.length > 0 ? clip(stderr, CLIP_BASH) : undefined,
        interrupted: detail?.interrupted === true ? true : undefined,
      };
    }
    default:
      return { tool, output: clip(text, CLIP_OTHER) };
  }
}

/**
 * A tool call, minus what its result already says. `patched` holds the calls
 * whose result came back with a structured patch, so the before and after text
 * is dropped here rather than sent twice.
 */
function compressUse(
  block: Record<string, unknown>,
  patched: ReadonlySet<string>,
): void {
  delete block.caller;

  const input = isObject(block.input) ? block.input : undefined;
  if (!input) return;

  // The result side drops a noise file's body, so the call side has to as well —
  // a `Write` otherwise carries the whole regenerated file as `content`.
  if (typeof input.file_path === "string" && omitReason(input.file_path)) {
    for (const field of ["content", "old_string", "new_string", "edits"])
      delete input[field];
    return;
  }

  if (typeof block.id === "string" && patched.has(block.id)) {
    delete input.old_string;
    delete input.new_string;
    delete input.edits;
    if (input.replace_all !== true) delete input.replace_all;
  }
  if (block.name === "Write" && typeof input.content === "string") {
    input.content = clip(input.content, CLIP_PATCH);
  }
}

/**
 * A pasted screenshot or a read image arrives as base64 and can be larger than
 * the rest of the session put together. What it was is worth a word; the bytes
 * are worth nothing to a model reading a transcript as text.
 */
function compressImage(block: Record<string, unknown>): void {
  const source = isObject(block.source) ? block.source : undefined;
  const type = typeof source?.media_type === "string" ? source.media_type : "image";
  block.source = { omitted: type };
}

/**
 * A record's time as the model reads it: a clock rather than an ISO string, cut
 * against the session's own start. A day marker is added when a session ran
 * past midnight or was resumed the next morning, which is exactly the gap the
 * model is meant to notice — without it `09:14:02` would look like the morning
 * before the work it follows.
 */
function at(base: string | undefined, timestamp: string | undefined): { at?: string } {
  const time = clockSeconds(timestamp);
  if (!time) return {};
  const days = daysApart(base, timestamp);
  return { at: days > 0 ? `+${days}d ${time}` : time };
}

export interface TrimmedTranscript {
  transcript: string;
  /** The same records, unjoined, so `selectRecords` can spend a budget on them. */
  records: string[];
  /** The first record's timestamp, readable, or nothing if none carried one. */
  startedAt?: string;
  /** Model-facing index to the uuid it stands for. Never sent. */
  uuids: (string | undefined)[];
  /** The same table the other way round, for the stage 0 candidates. */
  byUuid: Map<string, number>;
}

/**
 * Strips the transcript down to what the deep stage reads, and replaces each
 * record's uuid with `i`, its position in what the model is shown. The uuids
 * stay here and come back in `resolveAnchors`.
 *
 * The stored file keeps everything: `parseLines` needs `parentUuid` and
 * `isSidechain` to find the abandoned branches, so this runs on the way into the
 * prompt and nowhere else.
 */
export function trimForModel(raw: string): TrimmedTranscript {
  const records: Record<string, unknown>[] = [];

  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;

    let record: unknown;
    try {
      record = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isObject(record)) continue;
    if (!MODEL_RECORD_TYPES.has(record.type as string)) continue;
    records.push(record);
  }

  // A transcript this filter empties is one it does not understand. Sending the
  // model nothing at all reads as a clean session, so hand over the original.
  if (records.length === 0)
    return { transcript: raw, records: raw.split("\n"), uuids: [], byUuid: new Map() };

  // The clock every record is read against: one date on the session instead of
  // a date repeated on each of a few thousand lines.
  const base = records.find((record) => typeof record.timestamp === "string")
    ?.timestamp as string | undefined;

  // A result names its call but not the tool behind it, and an edit's call comes
  // before the patch that makes it redundant — so both directions are read first.
  const tools = new Map<string, string>();
  const patched = new Set<string>();
  for (const record of records) {
    for (const block of blocksOf(record)) {
      if (
        block.type === "tool_use" &&
        typeof block.id === "string" &&
        typeof block.name === "string"
      ) {
        tools.set(block.id, block.name);
      }
      if (
        block.type === "tool_result" &&
        typeof block.tool_use_id === "string"
      ) {
        const detail = isObject(record.toolUseResult)
          ? record.toolUseResult
          : undefined;
        const patch = detail?.structuredPatch;
        if (Array.isArray(patch) && patch.length > 0)
          patched.add(block.tool_use_id);
      }
    }
  }

  const kept: string[] = [];
  const uuids: (string | undefined)[] = [];
  const byUuid = new Map<string, number>();

  for (const record of records) {
    const uuid = typeof record.uuid === "string" ? record.uuid : undefined;
    const i = kept.length;
    if (uuid && !byUuid.has(uuid)) byUuid.set(uuid, i);

    for (const block of blocksOf(record)) {
      if (block.type === "tool_use") compressUse(block, patched);
      if (block.type === "image") compressImage(block);
      if (block.type === "thinking") delete block.signature;
      if (block.type === "tool_result") {
        const tool =
          typeof block.tool_use_id === "string"
            ? tools.get(block.tool_use_id)
            : undefined;
        block.content = compressResult(record, block, tool);
        delete block.is_error;
      }
    }

    // Folded into the blocks above, and the larger half of the transcript.
    delete record.toolUseResult;
    for (const field of NOISE_FIELDS) delete record[field];
    if (isObject(record.message)) {
      for (const field of MESSAGE_NOISE) delete record.message[field];
    }

    const timestamp = typeof record.timestamp === "string" ? record.timestamp : undefined;
    delete record.timestamp;

    kept.push(JSON.stringify({ i, ...at(base, timestamp), ...record }));
    uuids.push(uuid);
  }

  return { transcript: kept.join("\n"), records: kept, startedAt: stamp(base), uuids, byUuid };
}

/**
 * The deep stage input (§7.4): the transcripts stripped to their user and
 * assistant records, the diff, and the stage 0 candidates as hints. The budget
 * is shared evenly, so one huge session cannot push the others out of the
 * request — and it is spent after the trim, on content rather than client state.
 */
export function buildDeepInput(
  sessions: readonly DeepInputSource[],
  diff: DeepDiff,
  triage: TriageResponse,
  maxChars: number = deepMaxChars(),
  context: readonly ContextSite[] = [],
): DeepInput {
  const perSession =
    sessions.length > 0 ? Math.floor(maxChars / sessions.length) : maxChars;
  const uuids = new Map<string, (string | undefined)[]>();

  return {
    triage: {
      reason: triage.reason,
      likely_categories: triage.likely_categories,
    },
    diff,
    uuids,
    context: [...context],
    sessions: sessions.map((source) => {
      const trimmed = trimForModel(source.raw);
      if (source.sessionId) uuids.set(source.sessionId, trimmed.uuids);

      const candidates = source.candidates.map(
        ({ category, filePath, uuid, weight, detail }) => ({
          category,
          filePath,
          weight,
          detail,
          i: uuid ? trimmed.byUuid.get(uuid) : undefined,
        }),
      );

      // Heaviest first: a budget too small for every window should spend itself
      // on the candidates stage 0 was surest about rather than on the earliest.
      const anchors = candidates
        .filter((candidate): candidate is typeof candidate & { i: number } =>
          candidate.i !== undefined,
        )
        .sort((a, b) => b.weight - a.weight)
        .map((candidate) => candidate.i);

      return {
        sessionId: source.sessionId,
        startedAt: trimmed.startedAt,
        ...selectRecords(trimmed.records, anchors, perSession),
        candidates,
      };
    }),
  };
}

/**
 * Turns the model's indices back into the uuids the rest of ISY stores. An index
 * that resolves to nothing becomes a null anchor, which the gate then treats as
 * the unproven signal it is — a hallucinated number must not survive as one.
 */
export function resolveAnchors(
  signals: readonly ModelSignal[],
  uuids: ReadonlyMap<string, (string | undefined)[]>,
): Signal[] {
  return signals.map(({ anchor, ...signal }) => {
    const uuid = anchor ? uuids.get(anchor.sessionId)?.[anchor.i] : undefined;
    return {
      ...signal,
      anchor:
        anchor && uuid
          ? { sessionId: anchor.sessionId, uuid, kind: anchor.kind }
          : null,
    };
  });
}

const ajv = new Ajv({ allErrors: true });
const validateSignals = ajv.compile<ModelSignalsResponse>(SIGNALS_SCHEMA);

/** Throws on anything the schema rejects: the queue retries the whole job (§5.2). */
export function parseDeepResponse(json: unknown): ModelSignalsResponse {
  if (!validateSignals(json)) {
    throw new Error(
      `deep response does not match the schema: ${ajv.errorsText(validateSignals.errors)}`,
    );
  }
  return json;
}

/** No default, for the reason `stage1.ts:triageModel` gives. */
export function deepModel(): string {
  const model = process.env.ISY_MODEL_DEEP;
  if (!model) throw new Error("ISY_MODEL_DEEP is not set");
  return model;
}

export async function runStage2(
  input: DeepInput,
  provider: LlmProvider,
): Promise<{ signals: Signal[]; usage: LlmResponse }> {
  const usage = await provider.complete({
    model: deepModel(),
    system: DEEP_SYSTEM_PROMPT,
    // Field by field, not the whole object: `uuids` is the lookup table and stays here.
    user: JSON.stringify({
      triage: input.triage,
      diff: input.diff,
      sessions: input.sessions,
      context: input.context,
    }),
    responseSchema: SIGNALS_SCHEMA,
    schemaName: "isy_signals",
  });

  return {
    signals: resolveAnchors(parseDeepResponse(usage.json).signals, input.uuids),
    usage,
  };
}
