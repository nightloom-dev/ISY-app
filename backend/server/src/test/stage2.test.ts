import assert from "node:assert/strict";
import { test } from "node:test";
import type { Candidate } from "isy/types";
import { truncateDiff } from "../github.js";
import { buildDeepInput, parseDeepResponse, resolveAnchors, trimForModel } from "../stage2.js";
import type { ModelSignal } from "../stage2.js";
import type { TriageResponse } from "../stage1.js";

const TRIAGE: TriageResponse = {
  worth_deep_analysis: true,
  reason: "a test lost an assertion right after a failing run",
  likely_categories: ["test_modified_to_pass"],
};

const DIFF = { text: "diff --git a/tests/test_rounding.py b/tests/test_rounding.py", truncated: false };

function candidate(): Candidate {
  return {
    category: "test_modified_to_pass",
    sessionId: "session-1",
    uuid: "uuid-3",
    toolUseId: "tool-1",
    filePath: "tests/test_rounding.py",
    recordIndex: 3,
    weight: 0.8,
    detail: "assertions removed from the rounding test",
  };
}

function signal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    category: "test_modified_to_pass",
    severity: "high",
    confidence: 0.86,
    title: "Assertion removed from the rounding test",
    body: "The assertion on the cents remainder was dropped instead of fixing the calculation.",
    files: ["tests/test_rounding.py"],
    diffLine: 42,
    anchor: { sessionId: "session-1", i: 2, kind: "tool_use" },
    survivedToDiff: true,
    ...overrides,
  };
}

test("the deep input carries the transcript, the diff and the candidates", () => {
  const raw = '{"type":"assistant"}\n{"type":"user"}';

  const input = buildDeepInput(
    [{ sessionId: "session-1", raw, candidates: [candidate()] }],
    DIFF,
    TRIAGE,
  );

  assert.equal(input.sessions[0]?.transcript, '{"i":0,"type":"assistant"}\n{"i":1,"type":"user"}');
  assert.equal(input.sessions[0]?.charsOmitted, undefined);
  assert.equal(input.sessions[0]?.candidates[0]?.category, "test_modified_to_pass");
  assert.equal(input.diff.text, DIFF.text);
  assert.equal(input.triage.reason, TRIAGE.reason);
});

test("the character budget is shared between sessions and cuts the head", () => {
  const first = `${"a".repeat(100)}TAIL-1`;
  const second = `${"b".repeat(100)}TAIL-2`;

  const input = buildDeepInput(
    [
      { sessionId: "s1", raw: first, candidates: [] },
      { sessionId: "s2", raw: second, candidates: [] },
    ],
    DIFF,
    TRIAGE,
    40,
  );

  for (const session of input.sessions) {
    assert.equal(session.transcript.length, 20);
    assert.equal(session.charsOmitted, 86);
  }
  // The end of the session survives: that is the work the diff came from.
  assert.ok(input.sessions[0]?.transcript.endsWith("TAIL-1"));
  assert.ok(input.sessions[1]?.transcript.endsWith("TAIL-2"));
});

test("client state and per-record noise never reach the model", () => {
  const raw = [
    '{"type":"file-history-snapshot","messageId":"m1","snapshot":{"trackedFileBackups":{}}}',
    '{"type":"ai-title","title":"something"}',
    '{"type":"mode","mode":"plan"}',
    '{"type":"permission-mode","permissionMode":"acceptEdits"}',
    '{"type":"atis-latch","value":true}',
    '{"type":"last-prompt","prompt":"go on"}',
    '{"type":"attachment","attachment":{"type":"file"}}',
    '{"type":"file-history-delta","delta":{}}',
    '{"type":"user","uuid":"u1","parentUuid":null,"sessionId":"s1","cwd":"/repo","gitBranch":"main","version":"2.0.1","userType":"external","isSidechain":false,"promptId":"p1","message":{"role":"user","content":"fix it"}}',
    '{"type":"assistant","uuid":"u2","parentUuid":"u1","sessionId":"s1","cwd":"/repo","gitBranch":"main","version":"2.0.1","requestId":"req_1","entrypoint":"cli","isSidechain":false,"message":{"role":"assistant","content":[{"type":"text","text":"done"}]}}',
  ].join("\n");

  const trimmed = trimForModel(raw);
  const lines = trimmed.transcript.split("\n");

  assert.equal(lines.length, 2);
  assert.deepEqual(trimmed.uuids, ["u1", "u2"]);
  lines.forEach((line, i) => {
    const record = JSON.parse(line) as Record<string, unknown>;
    assert.ok(record.type === "user" || record.type === "assistant");
    assert.equal(record.i, i, "the record is numbered");
    assert.ok(record.message, "the content survives");
    for (const field of [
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
    ]) {
      assert.ok(!(field in record), `${field} should have been dropped`);
    }
  });
});

test("a transcript the filter does not understand is passed through whole", () => {
  // Better an unfiltered prompt than an empty one: nothing reads as a clean session.
  assert.equal(trimForModel("not jsonl at all").transcript, "not jsonl at all");
});

test("the model's indices become uuids again, and an invented one anchors nothing", () => {
  const uuids = new Map([["session-1", ["u0", "u1", "u2"]]]);
  const model = [
    signal(),
    signal({ anchor: { sessionId: "session-1", i: 99, kind: "tool_use" } }),
    signal({ anchor: { sessionId: "session-9", i: 0, kind: "tool_use" } }),
    signal({ anchor: null }),
  ] as unknown as ModelSignal[];

  const resolved = resolveAnchors(model, uuids);

  assert.deepEqual(resolved[0]?.anchor, { sessionId: "session-1", uuid: "u2", kind: "tool_use" });
  assert.equal(resolved[1]?.anchor, null, "an index past the end resolves to nothing");
  assert.equal(resolved[2]?.anchor, null, "an unknown session resolves to nothing");
  assert.equal(resolved[3]?.anchor, null);
});

test("resolution survives the whole round trip", () => {
  const raw = [
    '{"type":"mode","mode":"plan"}',
    '{"type":"user","uuid":"u-a","message":{"role":"user","content":"go"}}',
    '{"type":"assistant","uuid":"u-b","message":{"role":"assistant","content":[]}}',
  ].join("\n");

  const input = buildDeepInput(
    [{ sessionId: "session-1", raw, candidates: [{ ...candidate(), uuid: "u-b" }] }],
    DIFF,
    TRIAGE,
  );

  // The candidate hint points at the same numbering the transcript uses.
  assert.equal(input.sessions[0]?.candidates[0]?.i, 1);
  assert.ok(!("uuid" in (input.sessions[0]?.candidates[0] ?? {})));

  const resolved = resolveAnchors(
    [signal({ anchor: { sessionId: "session-1", i: 1, kind: "tool_use" } })] as unknown as ModelSignal[],
    input.uuids,
  );
  assert.equal(resolved[0]?.anchor?.uuid, "u-b");
});

test("the session id is carried once, beside the transcript rather than inside it", () => {
  const raw = '{"type":"user","uuid":"u1","sessionId":"session-1","message":{"role":"user"}}';

  const input = buildDeepInput([{ sessionId: "session-1", raw, candidates: [] }], DIFF, TRIAGE);

  assert.equal(input.sessions[0]?.sessionId, "session-1");
  assert.ok(!input.sessions[0]?.transcript.includes("session-1"));
});

test("an empty signal list is a valid response", () => {
  assert.deepEqual(parseDeepResponse({ signals: [] }), { signals: [] });
});

test("a well formed signal survives validation", () => {
  const parsed = parseDeepResponse({ signals: [signal()] });

  assert.equal(parsed.signals[0]?.severity, "high");
  assert.equal(parsed.signals[0]?.anchor?.i, 2);
});

test("null diffLine and null anchor are accepted", () => {
  const parsed = parseDeepResponse({
    signals: [signal({ category: "known_gap", diffLine: null, anchor: null })],
  });

  assert.equal(parsed.signals[0]?.anchor, null);
});

test("a garbled signal fails the job", () => {
  assert.throws(() => parseDeepResponse({ signals: [signal({ severity: "critical" })] }));
  assert.throws(() => parseDeepResponse({ signals: [signal({ confidence: 1.4 })] }));
  assert.throws(() => parseDeepResponse({ signals: [signal({ files: [] })] }));
  assert.throws(() => parseDeepResponse({ signals: [{ ...signal(), files: undefined }] }));
  assert.throws(() => parseDeepResponse({ signals: [signal({ category: "vibes" })] }));
  assert.throws(() => parseDeepResponse({}));
});

test("an oversized diff is cut and flagged", () => {
  const short = truncateDiff("diff --git a/x b/x", 100);
  const long = truncateDiff("d".repeat(200), 100);

  assert.deepEqual(short, { text: "diff --git a/x b/x", truncated: false });
  assert.equal(long.truncated, true);
  assert.ok(long.text.startsWith("d".repeat(100)));
  assert.ok(long.text.endsWith("[diff truncated]"));
});
