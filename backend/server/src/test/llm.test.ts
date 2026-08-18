import assert from "node:assert/strict";
import { test } from "node:test";
import { costUsd, deepseekProvider, parseCompletion } from "../llm.js";

function completion(content: string): Parameters<typeof parseCompletion>[0] {
  return {
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 1000, completion_tokens: 100 },
  };
}

test("parseCompletion reads the JSON body and the usage", () => {
  const result = parseCompletion(completion('{"worth_deep_analysis":false}'), "deepseek-v4-flash");

  assert.deepEqual(result.json, { worth_deep_analysis: false });
  assert.equal(result.tokensIn, 1000);
  assert.equal(result.tokensOut, 100);
  assert.ok(result.costUsd > 0);
});

test("parseCompletion unwraps a fenced block", () => {
  const result = parseCompletion(completion('```json\n{"ok":true}\n```'), "deepseek-v4-flash");

  assert.deepEqual(result.json, { ok: true });
});

test("parseCompletion rejects an empty or non-JSON completion", () => {
  assert.throws(() => parseCompletion(completion("   "), "deepseek-v4-flash"), /empty completion/);
  assert.throws(() => parseCompletion(completion("sure thing!"), "deepseek-v4-flash"), /not return JSON/);
});

test("costUsd bills both directions and stays at zero for an unpriced model", () => {
  assert.equal(costUsd("deepseek-v4-flash", 1_000_000, 1_000_000).toFixed(4), "0.3500");
  assert.equal(costUsd("some-new-model", 1_000_000, 1_000_000), 0);
});

test("the provider sends the schema and surfaces an error status", async () => {
  const original = globalThis.fetch;
  let sent: { url: string; body: Record<string, unknown> } | undefined;

  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent = { url: String(url), body: JSON.parse(String(init.body)) };
    return new Response('{"error":"no balance"}', { status: 402 });
  }) as typeof fetch;

  process.env.DEEPSEEK_API_KEY = "test-key";
  process.env.ISY_LLM_URL = "https://example.test/v1/chat/completions";

  try {
    await assert.rejects(
      deepseekProvider().complete({
        model: "deepseek-v4-flash",
        system: "system",
        user: "user",
        responseSchema: { type: "object" },
        maxTokens: 100,
        schemaName: "isy_triage",
      }),
      /llm request failed: 402/,
    );
  } finally {
    globalThis.fetch = original;
    delete process.env.ISY_LLM_URL;
  }

  assert.equal(sent?.url, "https://example.test/v1/chat/completions");
  assert.equal(sent?.body.model, "deepseek-v4-flash");
  assert.deepEqual((sent?.body.response_format as { json_schema: { name: string } }).json_schema.name, "isy_triage");
});
