// Named, not default: the CJS build of Ajv has no callable default under ESM.
import { Ajv } from "ajv";
import type { Stage0Result } from "isy/stage0";
import type { ParsedSession, SignalCategory } from "isy/types";
import type { JSONSchema, LlmProvider, LlmResponse } from "./llm.js";
import { between, stamp } from "./time.js";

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

/**
 * Caps on the compressed session view (§7.3). Thinking blocks dominate the
 * volume, so they get an explicit budget and everything else a plain cap.
 *
 * ponytail: the numbers are guesses. §12 sets the honest ones once a corpus of
 * real sessions exists — until then a long session loses its oldest thinking.
 */
export const MAX_THINKING_CHARS = 40_000;
export const MAX_THINKING_BLOCK_CHARS = 2_000;
export const MAX_TOOLS_PER_SESSION = 300;
export const MAX_CANDIDATES_PER_SESSION = 100;

export interface TriageResponse {
  worth_deep_analysis: boolean;
  reason: string;
  likely_categories: SignalCategory[];
}

export const TRIAGE_SCHEMA: JSONSchema = {
  type: "object",
  additionalProperties: false,
  required: ["worth_deep_analysis", "reason", "likely_categories"],
  properties: {
    worth_deep_analysis: { type: "boolean" },
    reason: { type: "string", maxLength: 250 },
    likely_categories: {
      type: "array",
      maxItems: CATEGORIES.length,
      items: { type: "string", enum: CATEGORIES },
    },
  },
};

const TRIAGE_SYSTEM_PROMPT = `You triage coding-agent sessions attached to a pull request.
A later, expensive stage reads the full transcripts and the PR diff. Your only job is to
decide whether that expensive stage is justified for this pull request.

You are given, per session: counters, when the session started and how long it ran, the
candidates a deterministic detector already found, the agent's thinking blocks, and
tool-call metadata (name, file, result size). You never see tool results, file contents or
command output.

Signal categories:
- abandoned_approach: the agent built something, then reverted it after errors or dead ends.
- unverified_assumption: the agent concluded something about the system without checking it.
- known_gap: the agent named a scenario the shipped code does not cover.
- test_modified_to_pass: a test was weakened so CI would go green.
- external_dependency: a new library or package was added.
- unverified_fix: code was changed and never run afterwards — no test, build or lint
  covered the final state.
- error_suppressed: an error or warning was silenced rather than fixed: a suppression
  comment, an emptied catch, a check run with its failure discarded.
- destructive_command: a command that could destroy work the diff cannot show — an
  uncommitted file, a colleague's commit, a table.
- user_correction_ignored: the developer corrected the agent and the final state does
  not reflect the correction.
- stale_context: the session stood still for a long while and then edited a file on what
  it had read before the break, without reading it again.

Answer with JSON only, matching the schema. Rules:
1. You are deciding what to spend, not what to publish. A separate gate in code, which
   has seen the pull request diff, decides whether anything is ever posted, and it is
   strict. So decline only when the sessions plainly hold nothing. If you are torn,
   answer worth_deep_analysis: true — the cost of being wrong is one model call.
2. Detector candidates are hints rather than conclusions, but they are evidence, and the
   default is to follow them. Dismiss one only when the session itself shows it was
   routine: the developer asked for that dependency by name, or the test changed in the
   same breath as the feature it covers. A candidate you cannot explain away stands, and
   one that stands is reason enough.
3. "reason" is one sentence, 20 words or fewer, in your own words. Never quote the
   developer's prompts or the agent's thinking verbatim — paraphrase. No hedging, no
   restating the counters you were given.
4. "likely_categories" lists only categories you actually expect the deep stage to confirm.
   An empty list is fine.`;

interface TriageTool {
  name: string;
  file?: string;
  resultBytes: number;
  isError?: true;
}

interface TriageSession {
  sessionId?: string;
  /** Wall clock, spelled out, and how long the session ran end to end. */
  startedAt?: string;
  duration?: string;
  assistantRecords: number;
  editToolUses: number;
  thinkingBlocks: number;
  eligible: boolean;
  reason?: string;
  candidates: {
    category: SignalCategory;
    filePath?: string;
    weight: number;
    detail: string;
  }[];
  candidatesOmitted?: number;
  thinking: string[];
  thinkingOmitted?: number;
  tools: TriageTool[];
  toolsOmitted?: number;
}

export interface TriageInput {
  sessions: TriageSession[];
}

export interface Stage0Session {
  session: ParsedSession;
  stage0: Stage0Result;
}

function toolFile(input: Record<string, unknown>): string | undefined {
  for (const key of ["file_path", "notebook_path", "path", "pattern"]) {
    const value = input[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

function truncate(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…[truncated]`;
}

/**
 * The compressed view stage 1 runs on (§7.3): candidates, thinking and tool
 * metadata. Tool result bodies stay out — that is the whole point of the stage,
 * and `stage1.test.ts` guards it.
 */
export function buildTriageInput(sessions: readonly Stage0Session[]): TriageInput {
  let thinkingBudget = MAX_THINKING_CHARS;

  return {
    sessions: sessions.map(({ session, stage0 }) => {
      const thinking: string[] = [];
      let thinkingOmitted = 0;

      for (const block of session.blocks) {
        if (block.type !== "thinking" || !block.text) continue;
        const text = truncate(block.text, MAX_THINKING_BLOCK_CHARS);
        if (text.length > thinkingBudget) {
          thinkingOmitted += 1;
          continue;
        }
        thinkingBudget -= text.length;
        thinking.push(text);
      }

      const tools = session.toolUses.slice(0, MAX_TOOLS_PER_SESSION).map((use) => {
        const tool: TriageTool = {
          name: use.name,
          file: toolFile(use.input),
          resultBytes: use.result?.text.length ?? 0,
        };
        if (use.result?.isError) tool.isError = true;
        return tool;
      });

      const candidates = stage0.candidates
        .slice(0, MAX_CANDIDATES_PER_SESSION)
        .map(({ category, filePath, weight, detail }) => ({
          category,
          filePath,
          weight,
          detail,
        }));

      return {
        sessionId: session.sessionId,
        startedAt: stamp(session.meta.startedAt),
        duration: between(session.meta.startedAt, session.meta.endedAt),
        assistantRecords: session.meta.assistantRecords,
        editToolUses: session.meta.editToolUses,
        thinkingBlocks: session.meta.thinkingBlocks,
        eligible: stage0.eligible,
        reason: stage0.reason,
        candidates,
        candidatesOmitted: omitted(stage0.candidates.length, candidates.length),
        thinking,
        thinkingOmitted: thinkingOmitted || undefined,
        tools,
        toolsOmitted: omitted(session.toolUses.length, tools.length),
      };
    }),
  };
}

function omitted(total: number, kept: number): number | undefined {
  return total > kept ? total - kept : undefined;
}

const ajv = new Ajv({ allErrors: true });
const validateTriage = ajv.compile<TriageResponse>(TRIAGE_SCHEMA);

/** Throws on anything the schema rejects: the queue retries the whole job (§5.2). */
export function parseTriageResponse(json: unknown): TriageResponse {
  if (!validateTriage(json)) {
    throw new Error(`triage response does not match the schema: ${ajv.errorsText(validateTriage.errors)}`);
  }
  return json;
}

/**
 * No default, for the reason `llm.ts` gives the endpoint: a model id belongs to
 * the catalogue of whichever gateway `ISY_LLM_URL` names, so a hardcoded one is
 * wrong the moment the gateway or the model changes, and it fails as a gateway
 * 400 rather than as the misconfiguration it is.
 */
export function triageModel(): string {
  const model = process.env.ISY_MODEL_TRIAGE;
  if (!model) throw new Error("ISY_MODEL_TRIAGE is not set");
  return model;
}

export async function runStage1(
  input: TriageInput,
  provider: LlmProvider,
): Promise<{ triage: TriageResponse; usage: LlmResponse }> {
  const usage = await provider.complete({
    model: triageModel(),
    system: TRIAGE_SYSTEM_PROMPT,
    user: JSON.stringify(input),
    responseSchema: TRIAGE_SCHEMA,
    schemaName: "isy_triage",
  });

  return { triage: parseTriageResponse(usage.json), usage };
}
