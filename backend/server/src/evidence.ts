import type { ParsedSession, ToolUse } from "isy/types";

/**
 * How the agent reached a signal, in the reviewer's terms: the last few tool
 * calls before the record the model anchored on. The body alone reads as an
 * assertion — the trail is what makes it checkable.
 *
 * Only tool calls, never message or thinking text: quoting the developer's
 * prompts or the agent's reasoning is ruled out on privacy grounds, and a tool
 * call is what the agent did rather than what it said.
 */
export interface EvidenceStep {
  /** Record index within the session, so two steps are visibly ordered. */
  i: number;
  tool: string;
  /** The one argument that says what the call was about. May be empty. */
  detail: string;
  failed?: boolean;
  /** When the call was made, so the trail can show where the agent paused. */
  at?: string;
}

export interface SignalEvidence {
  /** Index of the anchored record: equal to the last step when it is a tool call. */
  anchorIndex: number;
  steps: EvidenceStep[];
  /**
   * Tool calls before the window. Printed as one line above the trail: without
   * it the first step reads as the start of the session rather than as the
   * point the trail was cut, which is what made the trail look like a handful
   * of unrelated calls instead of the tail of a longer run.
   */
  omitted: number;
  startedAt?: string;
  endedAt?: string;
}

const MAX_STEPS = 5;
const MAX_DETAIL = 120;

/**
 * The argument worth showing, in order of preference. First match wins, so
 * `Bash` shows its command and every file tool shows its path without a table
 * of per-tool rules.
 */
const DETAIL_KEYS = [
  "command",
  "file_path",
  "notebook_path",
  "path",
  "pattern",
  "url",
  "description",
];

/** One line, no backticks: the detail is rendered inside a code span. */
export function detailOf(use: ToolUse): string {
  for (const key of DETAIL_KEYS) {
    const value = use.input[key];
    if (typeof value !== "string" || value.length === 0) continue;
    const flat = value.replace(/\s+/g, " ").replace(/`/g, "'").trim();
    return flat.length > MAX_DETAIL ? `${flat.slice(0, MAX_DETAIL - 1)}…` : flat;
  }
  return "";
}

function indexOfUuid(session: ParsedSession, uuid: string): number | undefined {
  const at = session.records.findIndex((record) => record.uuid === uuid);
  return at === -1 ? undefined : at;
}

/**
 * The trail behind one signal: up to `limit` tool calls ending at the anchored
 * record. An anchor whose uuid is not in this session — a mismatched signal, or
 * a transcript that changed under us — yields nothing, and the report then
 * prints the note without a trail rather than an invented one.
 */
export function buildEvidence(
  session: ParsedSession,
  anchorUuid: string,
  limit = MAX_STEPS,
): SignalEvidence | undefined {
  const anchorIndex = indexOfUuid(session, anchorUuid);
  if (anchorIndex === undefined) return undefined;

  const before = session.toolUses.filter((use) => use.recordIndex <= anchorIndex);
  const steps = before.slice(-limit).map((use) => ({
    i: use.recordIndex,
    tool: use.name,
    detail: detailOf(use),
    ...(use.result?.isError ? { failed: true } : {}),
    ...(use.timestamp === undefined ? {} : { at: use.timestamp }),
  }));

  if (steps.length === 0) return undefined;

  return {
    anchorIndex,
    steps,
    omitted: before.length - steps.length,
    startedAt: steps[0]!.at,
    endedAt: session.records[anchorIndex]?.timestamp,
  };
}
