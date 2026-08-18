/** JSON Schema, as far as the provider is concerned: an opaque object (§7.4). */
export type JSONSchema = Record<string, unknown>;

export interface LlmRequest {
  model: string;
  system: string;
  user: string;
  responseSchema: JSONSchema;
  maxTokens: number;
  /** Names the schema for the provider and shows up in logs. */
  schemaName?: string;
}

export interface LlmResponse {
  json: unknown;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export interface LlmProvider {
  complete(req: LlmRequest): Promise<LlmResponse>;
}

/**
 * Temporary development endpoint: the OpenCode Zen gateway, which already has a
 * balance on it. It speaks the OpenAI chat-completions protocol, same as
 * DeepSeek does, so only the URL changes when the pilot moves to DeepSeek
 * directly.
 */
const DEFAULT_URL = "https://opencode.ai/zen/go/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * USD per million tokens, by model id.
 *
 * ponytail: hand-copied from the provider price list and therefore stale by
 * definition — an unknown model simply costs 0 here and `Analysis.costUsd`
 * under-reports. Re-check the prices before anyone reads the numbers (§7.4).
 */
const PRICE_PER_MTOK: Record<string, { in: number; out: number }> = {
  "deepseek-v4-flash": { in: 0.07, out: 0.28 },
  "deepseek-v4-pro": { in: 0.28, out: 1.12 },
};

export function costUsd(model: string, tokensIn: number, tokensOut: number): number {
  const price = PRICE_PER_MTOK[model];
  if (!price) return 0;
  return (tokensIn * price.in + tokensOut * price.out) / 1_000_000;
}

interface ChatCompletion {
  choices?: { message?: { content?: string } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** Models answer with a fenced block often enough to be worth undoing here. */
function stripFence(text: string): string {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n?\s*```\s*$/.exec(text);
  return fenced?.[1] ?? text;
}

export function parseCompletion(body: ChatCompletion, model: string): LlmResponse {
  const content = body.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim().length === 0) {
    throw new Error("the model returned an empty completion");
  }

  let json: unknown;
  try {
    json = JSON.parse(stripFence(content));
  } catch {
    throw new Error(`the model did not return JSON: ${content.slice(0, 200)}`);
  }

  const tokensIn = body.usage?.prompt_tokens ?? 0;
  const tokensOut = body.usage?.completion_tokens ?? 0;
  return { json, tokensIn, tokensOut, costUsd: costUsd(model, tokensIn, tokensOut) };
}

/**
 * The single implementation behind `LlmProvider` (§7.4). No retries of its own:
 * a failed call fails the job and the queue retries the whole analysis (§5.2).
 */
export function deepseekProvider(): LlmProvider {
  return {
    async complete(req: LlmRequest): Promise<LlmResponse> {
      const apiKey = process.env.DEEPSEEK_API_KEY;
      if (!apiKey) throw new Error("DEEPSEEK_API_KEY is not set");

      const response = await fetch(process.env.ISY_LLM_URL ?? DEFAULT_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: req.model,
          max_tokens: req.maxTokens,
          // Triage is a judgement call, not a creative task (§7.3).
          temperature: 0,
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.user },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: req.schemaName ?? "response",
              schema: req.responseSchema,
              strict: true,
            },
          },
        }),
        signal: AbortSignal.timeout(
          Number(process.env.ISY_LLM_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS),
        ),
      });

      if (!response.ok) {
        const detail = (await response.text()).slice(0, 500);
        throw new Error(`llm request failed: ${response.status} ${detail}`);
      }

      return parseCompletion((await response.json()) as ChatCompletion, req.model);
    },
  };
}
