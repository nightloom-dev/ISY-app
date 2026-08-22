import assert from "node:assert/strict";
import { test } from "node:test";
import { costUsd, deepseekProvider, parseCompletion, resetNegotiatedFormat } from "../llm.js";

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
    resetNegotiatedFormat();
  }

  assert.equal(sent?.url, "https://example.test/v1/chat/completions");
  assert.equal(sent?.body.model, "deepseek-v4-flash");
  assert.deepEqual((sent?.body.response_format as { json_schema: { name: string } }).json_schema.name, "isy_triage");
});

test("steps down to a weaker response_format when the gateway refuses the strong one", async () => {
  const original = globalThis.fetch;
  const sent: Record<string, unknown>[] = [];

  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    sent.push(body);

    const format = (body.response_format as { type?: string } | undefined)?.type;
    // The OpenCode Zen gateway's actual answer, verbatim.
    if (format === "json_schema") {
      return new Response(
        '{"error":{"message":"Upstream request failed: This response_format type is unavailable now"}}',
        { status: 400 },
      );
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }));
  }) as typeof fetch;

  process.env.DEEPSEEK_API_KEY = "test-key";
  process.env.ISY_LLM_URL = "https://example.test/v1/chat/completions";
  delete process.env.ISY_LLM_RESPONSE_FORMAT;

  try {
    const first = await deepseekProvider().complete({
      model: "deepseek-v4-flash",
      system: "system",
      user: "user",
      responseSchema: { type: "object", properties: { ok: { type: "boolean" } } },
      maxTokens: 100,
      schemaName: "isy_triage",
    });
    assert.deepEqual(first.json, { ok: true });

    // Two requests: the rejected json_schema, then json_object.
    assert.equal(sent.length, 2);
    assert.equal((sent[1]?.response_format as { type: string }).type, "json_object");

    // Without provider-side enforcement the schema has to reach the model itself.
    const messages = sent[1]?.messages as { role: string; content: string }[];
    assert.match(messages[0]!.content, /must match this JSON Schema exactly/);
    assert.match(messages[0]!.content, /"properties"/);

    // The answer is remembered: the next call does not pay for the discovery again.
    await deepseekProvider().complete({
      model: "deepseek-v4-flash",
      system: "system",
      user: "user",
      responseSchema: { type: "object" },
      maxTokens: 100,
    });
    assert.equal(sent.length, 3);
    assert.equal((sent[2]?.response_format as { type: string }).type, "json_object");
  } finally {
    globalThis.fetch = original;
    delete process.env.ISY_LLM_URL;
    resetNegotiatedFormat();
  }
});

test("a failure that is not about the format is raised, not stepped down", async () => {
  const original = globalThis.fetch;
  let calls = 0;

  globalThis.fetch = (async () => {
    calls += 1;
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
      }),
      /llm request failed: 402/,
    );
    assert.equal(calls, 1, "a payment error must not be retried as a format problem");
  } finally {
    globalThis.fetch = original;
    delete process.env.ISY_LLM_URL;
    resetNegotiatedFormat();
  }
});
