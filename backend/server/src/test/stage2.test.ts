import assert from "node:assert/strict";
import { test } from "node:test";
import type { Candidate } from "isy/types";
import { truncateDiff } from "../github.js";
import { buildDeepInput, parseDeepResponse } from "../stage2.js";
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
    anchor: { sessionId: "session-1", uuid: "uuid-3", kind: "tool_use" },
    survivedToDiff: true,
    ...overrides,
  };
}

test("the deep input carries the full transcript, the diff and the candidates", () => {
  const raw = '{"type":"assistant"}\n{"type":"user"}';

  const input = buildDeepInput(
    [{ sessionId: "session-1", raw, candidates: [candidate()] }],
    DIFF,
    TRIAGE,
  );

  assert.equal(input.sessions[0]?.transcript, raw);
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

test("an empty signal list is a valid response", () => {
  assert.deepEqual(parseDeepResponse({ signals: [] }), { signals: [] });
});

test("a well formed signal survives validation", () => {
  const parsed = parseDeepResponse({ signals: [signal()] });

  assert.equal(parsed.signals[0]?.severity, "high");
  assert.equal(parsed.signals[0]?.anchor?.uuid, "uuid-3");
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
