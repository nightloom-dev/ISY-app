import type { FastifyBaseLogger } from "fastify";
import { storeLlmCall } from "./storage.js";

/** JSON Schema, as far as the provider is concerned: an opaque object. */
export type JSONSchema = Record<string, unknown>;

export interface LlmRequest {
  model: string;
  system: string;
  user: string;
  responseSchema: JSONSchema;
  /** Cap on what the model may write back. `MAX_OUTPUT_TOKENS` when omitted. */
  maxTokens?: number;
  /** Names the schema for the provider and shows up in logs. */
  schemaName?: string;
}

export interface LlmResponse {
  json: unknown;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  /**
   * What the model thought before answering, when the gateway hands it back.
   * Nothing in the pipeline reads it — it exists so a signal can be argued with
   * after the fact, and it is dumped next to the answer it produced. Note this
   * is the reasoning of the model ISY runs, not the `thinking` blocks of the
   * agent under analysis: those never leave the transcript.
   */
  reasoning?: string;
}

export interface LlmProvider {
  complete(req: LlmRequest): Promise<LlmResponse>;
}

/**
 * No default endpoint on purpose. Model ids belong to whichever gateway
 * `ISY_LLM_URL` names, so a wrong-but-plausible default answers a valid request
 * with "Model <id> is not supported" and the misconfiguration reads as a model
 * problem. Missing config fails loudly instead, like `ISY_LLM_KEY` does.
 */
const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * USD per million tokens, by model id.
 *
 * ponytail: hand-copied from the provider price list and therefore stale by
 * definition — an unknown model simply costs 0 here and `Analysis.costUsd`
 * under-reports. Re-check the prices before anyone reads the numbers.
 */
const PRICE_PER_MTOK: Record<string, { in: number; out: number }> = {
  "meta/muse-spark-1.3": { in: 1.25, out: 4.25 },
  // The contributor tier is cheap because Meta may train on what is sent, and
  // what is sent here is the user's transcript: test only, never prod.
  "meta/muse-spark-1.3-contributor": { in: 0.1, out: 0.2 },
};

export function costUsd(model: string, tokensIn: number, tokensOut: number): number {
  const price = PRICE_PER_MTOK[model];
  if (!price) return 0;
  return (tokensIn * price.in + tokensOut * price.out) / 1_000_000;
}

interface ChatCompletion {
  /** `reasoning` is an OpenRouter extension; a gateway without it simply omits it. */
  choices?: { message?: { content?: string; reasoning?: string } }[];
  /** `cost` is an OpenRouter extension; most gateways omit it. */
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
}

/** Models answer with a fenced block often enough to be worth undoing here. */
function stripFence(text: string): string {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n?\s*```\s*$/.exec(text);
  return fenced?.[1] ?? text;
}

/**
 * The model answered, but not with what was asked for: nothing, not JSON, or
 * JSON the stage's schema rejects. Its own class because it is the one failure
 * worth repeating at once and never later — `cascade.ts:askAgainIfMalformed`
 * asks again, `isPermanentLlmFailure` stops the queue from asking a third time.
 */
export class MalformedAnswer extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MalformedAnswer";
  }
}

export function parseCompletion(body: ChatCompletion, model: string): LlmResponse {
  const content = body.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim().length === 0) {
    throw new MalformedAnswer("the model returned an empty completion");
  }

  let json: unknown;
  try {
    json = JSON.parse(stripFence(content));
  } catch {
    throw new MalformedAnswer(`the model did not return JSON: ${content.slice(0, 200)}`);
  }

  const reasoning = body.choices?.[0]?.message?.reasoning;
  const tokensIn = body.usage?.prompt_tokens ?? 0;
  const tokensOut = body.usage?.completion_tokens ?? 0;
  // A gateway that bills the call knows the price better than the table below.
  const billed = body.usage?.cost;
  return {
    json,
    tokensIn,
    tokensOut,
    costUsd: typeof billed === "number" ? billed : costUsd(model, tokensIn, tokensOut),
    ...(typeof reasoning === "string" && reasoning.length > 0 ? { reasoning } : {}),
  };
}

/**
 * The single implementation behind `LlmProvider`. No retries of its own: the
 * cascade asks a malformed answer again once (`cascade.ts:askAgainIfMalformed`),
 * and any other failure fails the job for the queue to retry.
 */
/**
 * How the provider is asked for JSON, strongest first.
 *
 * `json_schema` is what a vendor's own endpoint accepts directly and it is the
 * only one that guarantees the shape. Gateways in front of them often do not: the
 * OpenCode Zen gateway answers `400 This response_format type is unavailable
 * now`. Since the operator picks the gateway and cannot be expected to know
 * which modes it speaks, the provider finds out for itself.
 *
 * Nothing downstream depends on the mode: `parseCompletion` already reads plain
 * text, strips a code fence and parses it, and Ajv validates the result against
 * the same schema either way. A weaker mode costs more malformed answers, each
 * a repeated call (`cascade.ts:askAgainIfMalformed`), not a wrong analysis.
 */
const FORMATS = ["json_schema", "json_object", "none"] as const;
type ResponseFormat = (typeof FORMATS)[number];

/**
 * Statuses a repeat cannot fix: the gateway is refusing this account or this
 * request, not having a bad minute. Rate limits and anything 5xx are absent on
 * purpose — those are what the backoff is for.
 *
 * One pull request paid for this list. A 403 asking for an age confirmation and
 * a 402 asking for credits both need a person, and the 1/5/25-minute backoff
 * only bought three more identical rejections each time a trigger arrived: nine
 * of its thirteen stage 2 calls were spent on failures already known to be
 * final.
 */
const PERMANENT_STATUS = new Set([400, 401, 402, 403, 404, 422]);

/**
 * Whether a failure is worth repeating at all. Walks the `cause` chain, so a
 * provider error the cascade has wrapped is still recognised.
 *
 * Permanent is about this job, not this pull request: the next webhook or
 * upload queues a fresh one, so a key or a balance fixed by hand is picked up
 * on the next trigger.
 *
 * A malformed answer is permanent by the time it gets here: the cascade has
 * already asked that call again once (`cascade.ts:askAgainIfMalformed`), and
 * the queue's retry would rerun every call of the analysis to ask it a third.
 */
export function isPermanentLlmFailure(cause: unknown): boolean {
  for (let err: unknown = cause; err instanceof Error; err = err.cause) {
    if (err instanceof MalformedAnswer) return true;
    const status = (err as { status?: unknown }).status;
    if (typeof status === "number") return PERMANENT_STATUS.has(status);
  }
  return false;
}

/**
 * The default is `json_object`, not the strongest mode, because a guaranteed
 * shape is not a guaranteed answer. Behind OpenRouter, the Meta endpoint took
 * the strict stage 2 schema and answered `{"signals": []}` on every one of 17
 * runs while reasoning for thousands of tokens; the same session and diff got a
 * published note the first time the schema went in as text. Triage's flat
 * schema came back filled in strict mode all along, so what the endpoint loses
 * is the nested, nullable signal object. An empty array passes validation and
 * reads as a clean pull request, so that failure is silent; a malformed
 * `json_object` answer fails Ajv and is retried, which costs a call, not the
 * finding. `ISY_LLM_RESPONSE_FORMAT=json_schema` opts back in per gateway.
 */
function configuredFormat(): ResponseFormat {
  const chosen = process.env.ISY_LLM_RESPONSE_FORMAT;
  return FORMATS.includes(chosen as ResponseFormat) ? (chosen as ResponseFormat) : "json_object";
}

/**
 * Remembered for the life of the process, so the discovery costs one rejected
 * request rather than one per analysis.
 */
let negotiated: ResponseFormat | undefined;

/** Forgets what the last gateway accepted. Tests only — one process, one gateway. */
export function resetNegotiatedFormat(): void {
  negotiated = undefined;
}

/** Whether a 400 is the gateway refusing the mode rather than refusing the request. */
function rejectsFormat(status: number, detail: string): boolean {
  return status === 400 && /response_format/i.test(detail);
}

function formatField(format: ResponseFormat, req: LlmRequest): Record<string, unknown> {
  if (format === "none") return {};
  if (format === "json_object") return { response_format: { type: "json_object" } };
  return {
    response_format: {
      type: "json_schema",
      json_schema: { name: req.schemaName ?? "response", schema: req.responseSchema, strict: true },
    },
  };
}

/**
 * Asks the gateway to return the model's reasoning along with the answer.
 *
 * Off unless `ISY_LLM_REASONING=1`, and asked for by name rather than always:
 * `reasoning` is an OpenRouter extension, and this file already met a gateway
 * that answers 400 to an extension it does not know. A 400 is permanent
 * (`PERMANENT_STATUS`), so sending it blind would kill every analysis on such a
 * gateway rather than lose one field. Reading the answer is unconditional —
 * a gateway that returns reasoning without being asked is logged either way.
 */
function reasoningField(): Record<string, unknown> {
  return process.env.ISY_LLM_REASONING === "1" ? { reasoning: { enabled: true } } : {};
}

/**
 * The schema reaches the model as text once the provider will not enforce it,
 * so a weaker mode still answers in the right shape.
 */
function systemFor(format: ResponseFormat, req: LlmRequest): string {
  if (format === "json_schema") return req.system;
  return `${req.system}\n\nReturn one JSON object and nothing else. It must match this JSON Schema exactly:\n${JSON.stringify(req.responseSchema)}`;
}

/**
 * ponytail: `DEEPSEEK_API_KEY` is the name this variable had while the gateway
 * was DeepSeek's. Read as a fallback so a deploy does not have to land in the
 * same minute as the edit to the environment file; drop it once every
 * environment names it `ISY_LLM_KEY`. The eval scripts check the same two.
 */
export function gatewayKey(): string | undefined {
  return process.env.ISY_LLM_KEY ?? process.env.DEEPSEEK_API_KEY;
}

/**
 * The most one call may write back, reasoning included.
 *
 * The answers are small — stage 2 has come back in 1.8k to 4.5k tokens — but
 * nothing else bounds them: the deep model may write 943k, which at $4.25 a
 * million is four dollars for one call on a run the plan counts as one
 * analysis. A cap truncates a runaway answer mid-string, which fails as
 * malformed and is asked again once (`cascade.ts:askAgainIfMalformed`); that
 * costs two calls at most, where no cap costs whatever the model felt like. `account.ts:OUTPUT_TOKEN_WEIGHT` bills what was written, and the queue
 * sizes parts with this ceiling on top (`queue.ts`).
 */
export const MAX_OUTPUT_TOKENS = 16_000;

/**
 * Named for the gateway, not for whoever is behind it today: the model is an
 * `ISY_MODEL_*` id and the vendor changes without this file changing with it.
 */
/** How long one model call may run before it is abandoned and the job retried. */
export function llmTimeoutMs(): number {
  return Number(process.env.ISY_LLM_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
}

export function gatewayProvider(): LlmProvider {
  return {
    async complete(req: LlmRequest): Promise<LlmResponse> {
      const apiKey = gatewayKey();
      if (!apiKey) throw new Error("ISY_LLM_KEY is not set");

      const url = process.env.ISY_LLM_URL;
      if (!url) throw new Error("ISY_LLM_URL is not set");
      const timeout = llmTimeoutMs();

      const send = async (format: ResponseFormat): Promise<Response> =>
        fetch(url, {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: req.model,
            max_tokens: req.maxTokens ?? MAX_OUTPUT_TOKENS,
            // Triage is a judgement call, not a creative task.
            temperature: 0,
            messages: [
              { role: "system", content: systemFor(format, req) },
              { role: "user", content: req.user },
            ],
            ...reasoningField(),
            ...formatField(format, req),
          }),
          signal: AbortSignal.timeout(timeout),
        });

      let format = negotiated ?? configuredFormat();
      let response = await send(format);

      // Step down one mode at a time, and only while the gateway is objecting
      // to the mode itself. Any other error is the caller's problem.
      while (!response.ok) {
        const detail = (await response.text()).slice(0, 500);
        const next = FORMATS[FORMATS.indexOf(format) + 1];
        if (!next || !rejectsFormat(response.status, detail)) {
          // Carried as a field as well as in the text, the way Octokit errors do
          // it: `isPermanentLlmFailure` reads the number, not the message.
          throw Object.assign(new Error(`llm request failed: ${response.status} ${detail}`), {
            status: response.status,
          });
        }
        format = next;
        negotiated = next;
        response = await send(format);
      }

      negotiated = format;
      return parseCompletion((await response.json()) as ChatCompletion, req.model);
    },
  };
}

/** What a dumped call is filed under, plus somewhere to complain to. */
export interface LlmLogContext {
  repoFullName: string;
  prNumber: number;
  prHeadSha: string;
  /** The queue attempt this call belongs to, so a retry does not look like the first try. */
  attempt: number;
  log: FastifyBaseLogger;
}

/** Stage names as the rest of the codebase says them, keyed by the schema each stage sends. */
const STAGE_BY_SCHEMA: Record<string, string> = {
  isy_triage: "stage1",
  isy_signals: "stage2",
};

/** Both stages send JSON as the user message; unwrapping it makes the dump readable. */
function readable(user: string): unknown {
  try {
    return JSON.parse(user);
  } catch {
    return user;
  }
}

async function dump(
  ctx: LlmLogContext,
  req: LlmRequest,
  startedAt: number,
  outcome: Record<string, unknown>,
): Promise<void> {
  const stage = STAGE_BY_SCHEMA[req.schemaName ?? ""] ?? req.schemaName ?? "llm";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");

  try {
    await storeLlmCall(
      ctx.repoFullName,
      ctx.prNumber,
      `${stamp}-${stage}-attempt${ctx.attempt}`,
      {
        stage,
        repo: ctx.repoFullName,
        prNumber: ctx.prNumber,
        prHeadSha: ctx.prHeadSha,
        attempt: ctx.attempt,
        model: req.model,
        durationMs: Date.now() - startedAt,
        system: req.system,
        user: readable(req.user),
        ...outcome,
      },
    );
  } catch (err) {
    ctx.log.warn({ err, repo: ctx.repoFullName, prNumber: ctx.prNumber }, "could not store the llm call");
  }
}

/**
 * Writes every request and the answer it got to disk, then behaves exactly like
 * the provider it wraps. A failed call is dumped too — with the error in place
 * of the response — because that is the one people actually want to read.
 *
 * Storage failures are logged and swallowed: a disk that will not take a debug
 * dump is not worth failing an analysis over. Set ISY_LLM_LOG=0 to turn it off.
 */
export function loggingProvider(inner: LlmProvider, ctx: LlmLogContext): LlmProvider {
  if (process.env.ISY_LLM_LOG === "0") return inner;

  return {
    async complete(req: LlmRequest): Promise<LlmResponse> {
      const startedAt = Date.now();
      try {
        const result = await inner.complete(req);
        await dump(ctx, req, startedAt, {
          response: result.json,
          ...(result.reasoning === undefined ? {} : { reasoning: result.reasoning }),
          tokensIn: result.tokensIn,
          tokensOut: result.tokensOut,
          costUsd: result.costUsd,
        });
        return result;
      } catch (cause) {
        await dump(ctx, req, startedAt, {
          error: cause instanceof Error ? cause.message : String(cause),
        });
        throw cause;
      }
    },
  };
}
