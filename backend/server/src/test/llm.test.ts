import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  MAX_OUTPUT_TOKENS,
  MalformedAnswer,
  costUsd,
  gatewayProvider,
  isPermanentLlmFailure,
  loggingProvider,
  parseCompletion,
  resetNegotiatedFormat,
} from "../llm.js";
import type { LlmLogContext, LlmProvider } from "../llm.js";

const logContext: LlmLogContext = {
  repoFullName: "acme/repo",
  prNumber: 7,
  prHeadSha: "abc123",
  attempt: 2,
  log: { warn() {} } as unknown as LlmLogContext["log"],
};

function completion(content: string): Parameters<typeof parseCompletion>[0] {
  return {
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 1000, completion_tokens: 100 },
  };
}

test("parseCompletion reads the JSON body and the usage", () => {
  const result = parseCompletion(
    completion('{"worth_deep_analysis":false}'),
    "meta/muse-spark-1.3-contributor",
  );

  assert.deepEqual(result.json, { worth_deep_analysis: false });
  assert.equal(result.tokensIn, 1000);
  assert.equal(result.tokensOut, 100);
  assert.ok(result.costUsd > 0);
});

test("parseCompletion keeps the reasoning the gateway returned", () => {
  const body = completion('{"ok":true}');
  const withReasoning = parseCompletion(
    { choices: [{ message: { ...body.choices![0]!.message, reasoning: "weighed rule 6" } }], usage: body.usage },
    "meta/muse-spark-1.3-contributor",
  );

  assert.equal(withReasoning.reasoning, "weighed rule 6");
  // A gateway that does not send one leaves the field off entirely.
  assert.equal(parseCompletion(body, "meta/muse-spark-1.3-contributor").reasoning, undefined);
});

test("parseCompletion prefers the cost the gateway billed", () => {
  const body = completion('{"ok":true}');
  const priced = parseCompletion(
    { ...body, usage: { ...body.usage, cost: 0.0042 } },
    "some-new-model",
  );

  assert.equal(priced.costUsd, 0.0042);
  // Without one, an unpriced model still falls back to the table's zero.
  assert.equal(parseCompletion(body, "some-new-model").costUsd, 0);
});

test("parseCompletion unwraps a fenced block", () => {
  const result = parseCompletion(
    completion('```json\n{"ok":true}\n```'),
    "meta/muse-spark-1.3-contributor",
  );

  assert.deepEqual(result.json, { ok: true });
});

test("parseCompletion rejects an empty or non-JSON completion", () => {
  assert.throws(
    () => parseCompletion(completion("   "), "meta/muse-spark-1.3-contributor"),
    /empty completion/,
  );
  assert.throws(
    () => parseCompletion(completion("sure thing!"), "meta/muse-spark-1.3-contributor"),
    /not return JSON/,
  );
  // The class the cascade asks again for, once (`cascade.ts:askAgainIfMalformed`).
  assert.throws(
    () => parseCompletion(completion("sure thing!"), "meta/muse-spark-1.3-contributor"),
    MalformedAnswer,
  );
});

test("costUsd bills both directions and stays at zero for an unpriced model", () => {
  assert.equal(
    costUsd("meta/muse-spark-1.3-contributor", 1_000_000, 1_000_000).toFixed(4),
    "0.3000",
  );
  assert.equal(costUsd("some-new-model", 1_000_000, 1_000_000), 0);
});

test("the provider sends the schema and surfaces an error status", async () => {
  const original = globalThis.fetch;
  let sent: { url: string; body: Record<string, unknown> } | undefined;

  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent = { url: String(url), body: JSON.parse(String(init.body)) };
    return new Response('{"error":"no balance"}', { status: 402 });
  }) as typeof fetch;

  process.env.ISY_LLM_KEY = "test-key";
  process.env.ISY_LLM_URL = "https://example.test/v1/chat/completions";
  // The schema travels as a parameter only in strict mode, which is opt-in.
  process.env.ISY_LLM_RESPONSE_FORMAT = "json_schema";

  try {
    await assert.rejects(
      gatewayProvider().complete({
        model: "meta/muse-spark-1.3-contributor",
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
    delete process.env.ISY_LLM_RESPONSE_FORMAT;
    resetNegotiatedFormat();
  }

  assert.equal(sent?.url, "https://example.test/v1/chat/completions");
  assert.equal(sent?.body.model, "meta/muse-spark-1.3-contributor");
  assert.deepEqual(
    (sent?.body.response_format as { json_schema: { name: string } })
      .json_schema.name,
    "isy_triage",
  );
});

test("loggingProvider dumps the prompt and the answer, and passes the result through", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "isy-llm-log-"));
  const saved = process.env.ISY_DATA_DIR;
  process.env.ISY_DATA_DIR = dataDir;

  const inner: LlmProvider = {
    async complete() {
      return {
        json: { worth_deep_analysis: true },
        tokensIn: 10,
        tokensOut: 2,
        costUsd: 0.5,
      };
    },
  };

  try {
    const result = await loggingProvider(inner, logContext).complete({
      model: "meta/muse-spark-1.3-contributor",
      system: "system prompt",
      user: JSON.stringify({ sessions: [] }),
      responseSchema: { type: "object" },
      maxTokens: 100,
      schemaName: "isy_triage",
    });
    assert.deepEqual(result.json, { worth_deep_analysis: true });

    const dir = join(dataDir, "llm", "acme_repo", "pr-7");
    const files = await readdir(dir);
    assert.equal(files.length, 1);
    assert.match(files[0], /stage1-attempt2\.json$/);

    const dumped = JSON.parse(await readFile(join(dir, files[0]), "utf8"));
    assert.equal(dumped.system, "system prompt");
    assert.deepEqual(dumped.user, { sessions: [] });
    assert.deepEqual(dumped.response, { worth_deep_analysis: true });
    assert.equal(dumped.tokensIn, 10);
  } finally {
    if (saved === undefined) delete process.env.ISY_DATA_DIR;
    else process.env.ISY_DATA_DIR = saved;
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("loggingProvider dumps a failed call and rethrows it", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "isy-llm-log-"));
  const saved = process.env.ISY_DATA_DIR;
  process.env.ISY_DATA_DIR = dataDir;

  const inner: LlmProvider = {
    async complete() {
      throw new Error("llm request failed: 402");
    },
  };

  try {
    await assert.rejects(
      loggingProvider(inner, logContext).complete({
        model: "meta/muse-spark-1.3",
        system: "system prompt",
        user: "not json",
        responseSchema: { type: "object" },
        maxTokens: 100,
        schemaName: "isy_signals",
      }),
      /402/,
    );

    const dir = join(dataDir, "llm", "acme_repo", "pr-7");
    const [file] = await readdir(dir);
    assert.match(file, /stage2-attempt2\.json$/);

    const dumped = JSON.parse(await readFile(join(dir, file), "utf8"));
    assert.equal(dumped.user, "not json");
    assert.equal(dumped.error, "llm request failed: 402");
  } finally {
    if (saved === undefined) delete process.env.ISY_DATA_DIR;
    else process.env.ISY_DATA_DIR = saved;
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("asks for json_object by default, with the schema in the prompt", async () => {
  const original = globalThis.fetch;
  const sent: Record<string, unknown>[] = [];

  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
    );
  }) as typeof fetch;

  process.env.ISY_LLM_KEY = "test-key";
  process.env.ISY_LLM_URL = "https://example.test/v1/chat/completions";
  delete process.env.ISY_LLM_RESPONSE_FORMAT;

  try {
    const answer = await gatewayProvider().complete({
      model: "meta/muse-spark-1.3-contributor",
      system: "system",
      user: "user",
      responseSchema: {
        type: "object",
        properties: { ok: { type: "boolean" } },
      },
      maxTokens: 100,
    });
    assert.deepEqual(answer.json, { ok: true });

    assert.equal(sent.length, 1);
    assert.equal(
      (sent[0]?.response_format as { type: string }).type,
      "json_object",
    );
    const messages = sent[0]?.messages as { role: string; content: string }[];
    assert.match(messages[0]!.content, /must match this JSON Schema exactly/);
  } finally {
    globalThis.fetch = original;
    delete process.env.ISY_LLM_URL;
    resetNegotiatedFormat();
  }
});

test("steps down to a weaker response_format when the gateway refuses the strong one", async () => {
  const original = globalThis.fetch;
  const sent: Record<string, unknown>[] = [];

  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    sent.push(body);

    const format = (body.response_format as { type?: string } | undefined)
      ?.type;
    // The OpenCode Zen gateway's actual answer, verbatim.
    if (format === "json_schema") {
      return new Response(
        '{"error":{"message":"Upstream request failed: This response_format type is unavailable now"}}',
        { status: 400 },
      );
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
    );
  }) as typeof fetch;

  process.env.ISY_LLM_KEY = "test-key";
  process.env.ISY_LLM_URL = "https://example.test/v1/chat/completions";
  // Opted in: the strict mode is no longer the default.
  process.env.ISY_LLM_RESPONSE_FORMAT = "json_schema";

  try {
    const first = await gatewayProvider().complete({
      model: "meta/muse-spark-1.3-contributor",
      system: "system",
      user: "user",
      responseSchema: {
        type: "object",
        properties: { ok: { type: "boolean" } },
      },
      maxTokens: 100,
      schemaName: "isy_triage",
    });
    assert.deepEqual(first.json, { ok: true });

    // Two requests: the rejected json_schema, then json_object.
    assert.equal(sent.length, 2);
    assert.equal(
      (sent[1]?.response_format as { type: string }).type,
      "json_object",
    );

    // Without provider-side enforcement the schema has to reach the model itself.
    const messages = sent[1]?.messages as { role: string; content: string }[];
    assert.match(messages[0]!.content, /must match this JSON Schema exactly/);
    assert.match(messages[0]!.content, /"properties"/);

    // The answer is remembered: the next call does not pay for the discovery again.
    await gatewayProvider().complete({
      model: "meta/muse-spark-1.3-contributor",
      system: "system",
      user: "user",
      responseSchema: { type: "object" },
      maxTokens: 100,
    });
    assert.equal(sent.length, 3);
    assert.equal(
      (sent[2]?.response_format as { type: string }).type,
      "json_object",
    );
  } finally {
    globalThis.fetch = original;
    delete process.env.ISY_LLM_URL;
    delete process.env.ISY_LLM_RESPONSE_FORMAT;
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

  process.env.ISY_LLM_KEY = "test-key";
  process.env.ISY_LLM_URL = "https://example.test/v1/chat/completions";

  try {
    await assert.rejects(
      gatewayProvider().complete({
        model: "meta/muse-spark-1.3-contributor",
        system: "system",
        user: "user",
        responseSchema: { type: "object" },
        maxTokens: 100,
      }),
      /llm request failed: 402/,
    );
    assert.equal(
      calls,
      1,
      "a payment error must not be retried as a format problem",
    );
  } finally {
    globalThis.fetch = original;
    delete process.env.ISY_LLM_URL;
    resetNegotiatedFormat();
  }
});

test("a rejected request carries its status, and the refusal counts as permanent", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('{"error":{"message":"18+ age confirmation"}}', { status: 403 })) as typeof fetch;

  process.env.ISY_LLM_KEY = "test-key";
  process.env.ISY_LLM_URL = "https://example.test/v1/chat/completions";

  let thrown: unknown;
  try {
    await gatewayProvider().complete({
      model: "meta/muse-spark-1.3",
      system: "system",
      user: "user",
      responseSchema: { type: "object" },
    });
  } catch (cause) {
    thrown = cause;
  } finally {
    globalThis.fetch = original;
    delete process.env.ISY_LLM_URL;
    resetNegotiatedFormat();
  }

  assert.equal((thrown as { status?: number }).status, 403);
  assert.equal(isPermanentLlmFailure(thrown), true);
  // Wrapped on its way up by CascadeError, and still recognised.
  assert.equal(isPermanentLlmFailure(new Error("stage 2 failed", { cause: thrown })), true);
});

test("a rate limit, a gateway fault and a dropped socket stay retryable", () => {
  assert.equal(isPermanentLlmFailure(Object.assign(new Error("slow down"), { status: 429 })), false);
  assert.equal(isPermanentLlmFailure(Object.assign(new Error("bad gateway"), { status: 502 })), false);
  // Nothing carries a status: a timeout or a socket error retries as it always did.
  assert.equal(isPermanentLlmFailure(new Error("fetch failed")), false);
});

test("every call is capped, so one runaway answer cannot cost more than the run bills", async () => {
  const original = globalThis.fetch;
  let body: Record<string, unknown> | undefined;

  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    body = JSON.parse(String(init.body)) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: '{"ok":true}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 2 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  process.env.ISY_LLM_KEY = "test-key";
  process.env.ISY_LLM_URL = "https://example.test/v1/chat/completions";

  try {
    await gatewayProvider().complete({
      model: "meta/muse-spark-1.3",
      system: "system",
      user: "user",
      responseSchema: { type: "object" },
    });
  } finally {
    globalThis.fetch = original;
    delete process.env.ISY_LLM_URL;
    resetNegotiatedFormat();
  }

  assert.equal(body?.max_tokens, MAX_OUTPUT_TOKENS);
});
