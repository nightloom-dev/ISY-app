// Named, not default: the CJS build of Ajv has no callable default under ESM.
import { Ajv } from "ajv";
import type { Candidate, SignalCategory } from "isy/types";
import type { JSONSchema, LlmProvider, LlmResponse } from "./llm.js";
import type { TriageResponse } from "./stage1.js";

const CATEGORIES: SignalCategory[] = [
  "abandoned_approach",
  "unverified_assumption",
  "known_gap",
  "test_modified_to_pass",
  "external_dependency",
];

export const SEVERITIES = ["low", "medium", "high"] as const;
export type Severity = (typeof SEVERITIES)[number];

const DEEP_MAX_TOKENS = 4000;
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
}

export interface SignalsResponse {
  signals: Signal[];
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
          files: { type: "array", minItems: 1, maxItems: 10, items: { type: "string" } },
          diffLine: { type: ["integer", "null"], minimum: 1 },
          anchor: {
            type: ["object", "null"],
            additionalProperties: false,
            required: ["sessionId", "uuid", "kind"],
            properties: {
              sessionId: { type: "string" },
              uuid: { type: "string" },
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

Signal categories:
- abandoned_approach: the agent built something, then reverted it after errors or dead ends.
- unverified_assumption: the agent concluded something about the system without checking it.
- known_gap: the agent noted a scenario it did not cover.
- test_modified_to_pass: a test was weakened so CI would go green.
- external_dependency: a new library or package was added.

Answer with JSON only, matching the schema. No prose outside the JSON. Rules:
1. Never quote the developer's prompts or the agent's thinking verbatim. Paraphrase in your
   own words. This is a product requirement, not a style preference.
2. Every signal names at least one file, and sets "diffLine" when you can place it in the
   diff. Use null when you cannot — never guess a line number.
3. "anchor" points at the transcript record that proves the signal: the sessionId, the
   record uuid and its kind ("tool_use" or "message"). Only known_gap may use null.
4. "survivedToDiff" says whether the change behind the signal is still present in the diff.
   For abandoned_approach, false is the normal case: the point is that it was dropped.
5. An empty "signals" array is a correct and expected answer. Report routine work as nothing.
   A dependency the task obviously required, or a test edited alongside the feature it
   covers, is not a signal.
6. "confidence" is your own estimate that the signal is real, from 0 to 1. "severity" is how
   much a reviewer should care: high only for something that would change the review.

Wording. "body" is the only text a reviewer sees, and they read it in passing:
7. One sentence, 25 words or fewer. What happened, and in what code. Then stop. A second
   sentence is allowed only to carry a fact the first one could not hold — never to
   qualify, soften, recommend, or round the note off.
8. Open with the fact. Banned openings: "It appears", "It seems", "The agent", "This may",
   "Consider", "Note that", "Worth noting". No hedging, no advice, no questions.
9. Never restate the category — it is printed above the body — and never describe what the
   diff plainly shows. The reviewer has the diff; you have what the diff cannot say.
10. Name the concrete thing: the function, the flag, the test, the package. A signal that
    cannot be said concretely in one sentence is too vague to publish — leave it out.
11. "title" is a short noun phrase under 60 characters. It merges duplicates across
    sessions and is not shown to the reviewer, so spend no effort on phrasing it.`;

export interface DeepDiff {
  text: string;
  truncated: boolean;
}

export interface DeepSession {
  sessionId?: string;
  transcript: string;
  /** Characters cut from the head of the transcript to fit the budget. */
  charsOmitted?: number;
  candidates: Pick<Candidate, "category" | "filePath" | "uuid" | "weight" | "detail">[];
}

export interface DeepInput {
  triage: Pick<TriageResponse, "reason" | "likely_categories">;
  diff: DeepDiff;
  sessions: DeepSession[];
}

export interface DeepInputSource {
  sessionId?: string;
  /** Full transcript text, already redacted on the client (§4.4). */
  raw: string;
  candidates: readonly Candidate[];
}

/** Keeps the end of a session: the later work is the work the diff came from. */
function keepTail(text: string, limit: number): { transcript: string; charsOmitted?: number } {
  if (text.length <= limit) return { transcript: text };
  return { transcript: text.slice(text.length - limit), charsOmitted: text.length - limit };
}

/**
 * The deep stage input (§7.4): full transcripts, the diff, and the stage 0
 * candidates as hints. The budget is shared evenly, so one huge session cannot
 * push the others out of the request.
 */
export function buildDeepInput(
  sessions: readonly DeepInputSource[],
  diff: DeepDiff,
  triage: TriageResponse,
  maxChars: number = deepMaxChars(),
): DeepInput {
  const perSession = sessions.length > 0 ? Math.floor(maxChars / sessions.length) : maxChars;

  return {
    triage: { reason: triage.reason, likely_categories: triage.likely_categories },
    diff,
    sessions: sessions.map((source) => ({
      sessionId: source.sessionId,
      ...keepTail(source.raw, perSession),
      candidates: source.candidates.map(({ category, filePath, uuid, weight, detail }) => ({
        category,
        filePath,
        uuid,
        weight,
        detail,
      })),
    })),
  };
}

const ajv = new Ajv({ allErrors: true });
const validateSignals = ajv.compile<SignalsResponse>(SIGNALS_SCHEMA);

/** Throws on anything the schema rejects: the queue retries the whole job (§5.2). */
export function parseDeepResponse(json: unknown): SignalsResponse {
  if (!validateSignals(json)) {
    throw new Error(
      `deep response does not match the schema: ${ajv.errorsText(validateSignals.errors)}`,
    );
  }
  return json;
}

export function deepModel(): string {
  return process.env.ISY_MODEL_DEEP ?? "deepseek-v4-pro";
}

export async function runStage2(
  input: DeepInput,
  provider: LlmProvider,
): Promise<{ signals: Signal[]; usage: LlmResponse }> {
  const usage = await provider.complete({
    model: deepModel(),
    system: DEEP_SYSTEM_PROMPT,
    user: JSON.stringify(input),
    responseSchema: SIGNALS_SCHEMA,
    maxTokens: DEEP_MAX_TOKENS,
    schemaName: "isy_signals",
  });

  return { signals: parseDeepResponse(usage.json).signals, usage };
}
