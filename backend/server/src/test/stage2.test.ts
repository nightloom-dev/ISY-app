import assert from "node:assert/strict";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import type { Candidate } from "isy/types";
import { truncateDiff } from "../github.js";
import { maskTranscript } from "../mask.js";
import {
  buildDeepInput,
  buildDeepPasses,
  parseDeepResponse,
  resolveAnchors,
  trimForModel,
} from "../stage2.js";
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

test("a candidate deep in a long session survives the budget, and the gaps are marked", () => {
  // Sixty records, each about the same size, with the flagged one far from the end:
  // on the tail rule alone it was the first thing the budget threw away.
  const raw = Array.from({ length: 60 }, (_, n) =>
    JSON.stringify({ type: "assistant", uuid: `u${n}`, message: { role: "assistant", content: "x" } }),
  ).join("\n");

  const flagged: Candidate = { ...candidate(), uuid: "u10", recordIndex: 10 };
  const input = buildDeepInput([{ sessionId: "s1", raw, candidates: [flagged] }], DIFF, TRIAGE, 900);

  const session = input.sessions[0]!;
  const shown = [...session.transcript.matchAll(/"i":(\d+)/g)].map((match) => Number(match[1]));

  assert.equal(session.candidates[0]?.i, 10, "the candidate still resolves to its record");
  assert.ok(shown.includes(10), "and that record is in what the model is shown");
  // Its neighbours come with it: an anchor alone says what happened, not what it followed.
  for (const near of [7, 8, 9, 11, 12, 13]) assert.ok(shown.includes(near), `record ${near}`);
  // The end of the session is still bought with what the anchor left over.
  assert.ok(shown.includes(59), "the last record survives");
  // And the jump between the two pieces is declared rather than hidden.
  assert.match(session.transcript, /\{"gap":\d+\}/);
  assert.ok((session.charsOmitted ?? 0) > 0);
});

/** Records of about the same size each, the shape a long session takes after the trim. */
function uniformSession(length: number): string {
  return Array.from({ length }, (_, n) =>
    JSON.stringify({ type: "assistant", uuid: `u${n}`, message: { role: "assistant", content: "x" } }),
  ).join("\n");
}

/** The record numbers a transcript shows, in order. */
function recordsShown(transcript: string): number[] {
  return [...transcript.matchAll(/"i":(\d+)/g)].map((match) => Number(match[1]));
}

test("a session longer than one request is read in parts, every record exactly once", () => {
  const flagged: Candidate = { ...candidate(), uuid: "u45", recordIndex: 45 };
  const passes = buildDeepPasses(
    [
      { sessionId: "short", raw: uniformSession(3), candidates: [] },
      { sessionId: "long", raw: uniformSession(60), candidates: [flagged] },
    ],
    DIFF,
    TRIAGE,
    900,
    [],
    10,
  );

  assert.ok(passes.length > 1, "one request could not hold it");
  const seen = new Map<string, number[]>();
  for (const [index, pass] of passes.entries()) {
    assert.deepEqual(pass.part, { index: index + 1, of: passes.length });
    assert.equal(pass.diff, DIFF, "every part judges against the same diff");

    let chars = 0;
    for (const session of pass.sessions) {
      const shown = recordsShown(session.transcript);
      seen.set(session.sessionId!, [...(seen.get(session.sessionId!) ?? []), ...shown]);
      chars += session.transcript
        .split("\n")
        .filter((line) => !line.startsWith('{"gap"'))
        .reduce((sum, line) => sum + line.length + 1, 0);
      // Nothing was cut, only moved to another request.
      assert.equal(session.charsOmitted, undefined);
      // A hint travels with the part that shows its record.
      for (const hint of session.candidates) assert.ok(shown.includes(hint.i!));
    }
    assert.ok(chars <= 900, `part ${index + 1} carries ${chars} characters`);
  }

  assert.deepEqual(seen.get("short"), [0, 1, 2]);
  assert.deepEqual(seen.get("long"), Array.from({ length: 60 }, (_, n) => n));
  const hints = passes.flatMap((pass) => pass.sessions.flatMap((session) => session.candidates));
  assert.equal(hints.length, 1, "and is sent once");

  // Only the last piece of a session says nothing follows it: the prompt keeps
  // unverified_fix off the others, since the test run may be in the next part.
  const pieces = passes.flatMap((pass) => pass.sessions).filter((s) => s.sessionId === "long");
  assert.deepEqual(
    pieces.map((piece) => piece.continues),
    [...Array<true>(pieces.length - 1).fill(true), undefined],
  );
});

test("past the request cap a long session is cut as before: candidates, then the end", () => {
  const flagged: Candidate = { ...candidate(), uuid: "u10", recordIndex: 10 };
  const passes = buildDeepPasses(
    [{ sessionId: "s1", raw: uniformSession(60), candidates: [flagged] }],
    DIFF,
    TRIAGE,
    900,
    [],
    2,
  );

  assert.ok(passes.length <= 2, `${passes.length} requests against a cap of 2`);
  const shown = passes.flatMap((pass) =>
    pass.sessions.flatMap((session) => recordsShown(session.transcript)),
  );
  assert.ok(shown.includes(10), "the candidate's record is read");
  assert.ok(shown.includes(59), "and so is the end of the session");
  assert.ok(shown.length < 60);
  assert.ok((passes[0]?.sessions[0]?.charsOmitted ?? 0) > 0, "and what was dropped is declared");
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

test("records carry a clock rather than an ISO string, and a later day says so", () => {
  const raw = [
    '{"type":"user","uuid":"u1","parentUuid":null,"timestamp":"2026-08-18T22:41:07.412Z","message":{"role":"user","content":"fix it"}}',
    '{"type":"assistant","uuid":"u2","parentUuid":"u1","timestamp":"2026-08-19T09:14:02.006Z","message":{"role":"assistant","content":[{"type":"text","text":"done"}]}}',
  ].join("\n");

  const trimmed = trimForModel(raw);
  const [first, second] = trimmed.transcript
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);

  assert.equal(trimmed.startedAt, "18 Aug 2026 22:41 UTC");
  assert.equal(first?.at, "22:41:07");
  // Resumed the next morning: without the day the second record would read as
  // the morning before the work it follows.
  assert.equal(second?.at, "+1d 09:14:02");
  assert.ok(!("timestamp" in first!), "the ISO string is replaced, not repeated");
});

test("harness turns and the 2.1.30x envelope stay out of the prompt", () => {
  const raw = [
    '{"type":"user","uuid":"u1","message":{"role":"user","content":"fix it"},"serverClassifierContext":{"git_state":"acme/private-repo"},"requestRef":"r1"}',
    '{"type":"user","uuid":"m1","isMeta":true,"message":{"role":"user","content":"Base directory for this skill: ~/s"}}',
    '{"type":"user","uuid":"c1","isCompactSummary":true,"message":{"role":"user","content":"This session is being continued"}}',
    '{"type":"assistant","uuid":"a1","message":{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}],"input_transformations":[]},"wireToolInputs":{"t1":{"command":"ls"}}}',
  ].join("\n");

  const lines = trimForModel(raw).transcript.split("\n");
  assert.equal(lines.length, 2);
  assert.doesNotMatch(lines.join("\n"), /private-repo|requestRef|wireToolInputs|input_transformations|skill|continued/);
});

test("a transcript the filter does not understand is passed through whole", () => {
  // Better an unfiltered prompt than an empty one: nothing reads as a clean session.
  assert.equal(trimForModel("not jsonl at all").transcript, "not jsonl at all");
});

test("a session reaches the model a record at a time, never all of it in the heap", () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  // Four bytes each on the line and 24 each in the heap: past the string, an array holds them boxed.
  const raw = Array.from(
    { length: 8 },
    (_, n) => `{"type":"user","uuid":"n${n}","x":["",${"0.5,".repeat(1_000_000)}0]}`,
  ).join("\n");

  const parse = JSON.parse;
  collect();
  const baseline = process.memoryUsage().heapUsed;
  let peak = 0;
  JSON.parse = (text: string) => {
    collect();
    peak = Math.max(peak, process.memoryUsage().heapUsed - baseline);
    return parse(text);
  };
  try {
    assert.equal(trimForModel(raw).records.length, 8);
  } finally {
    JSON.parse = parse;
  }
  // What was kept of the lines before, 4 MB each. A parsed record held any longer is 24.
  assert.ok(peak < 50 * 1024 * 1024, `the heap grew by ${Math.round(peak / 1024 / 1024)} MB`);
});

/** One call and its result, in the shape a real transcript stores them. */
function call(
  id: string,
  name: string,
  input: Record<string, unknown>,
  result: { content: unknown; isError?: boolean; toolUseResult?: unknown },
): string[] {
  return [
    JSON.stringify({
      type: "assistant",
      uuid: `use-${id}`,
      message: {
        role: "assistant",
        model: "claude-opus-5",
        usage: { input_tokens: 12, output_tokens: 3 },
        stop_reason: "tool_use",
        content: [{ type: "tool_use", id, name, input, caller: { type: "direct" } }],
      },
    }),
    JSON.stringify({
      type: "user",
      uuid: `res-${id}`,
      toolUseResult: result.toolUseResult,
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: id, content: result.content, is_error: result.isError },
        ],
      },
    }),
  ];
}

/** The compressed blocks of one trimmed transcript, in order. */
function blocks(raw: string): Record<string, unknown>[] {
  return trimForModel(raw)
    .transcript.split("\n")
    .flatMap((line) => (JSON.parse(line) as { message: { content: unknown } }).message.content as never[])
    .filter((block: Record<string, unknown>) => block.type === "tool_use" || block.type === "tool_result");
}

test("Write reports what it did, not the sentence saying it did it", () => {
  const body = "export const rate = 0.2;\nexport const cap = 100;\n";
  const raw = call(
    "t1",
    "Write",
    { file_path: "/repo/src/rate.ts", content: body },
    {
      content: "File created successfully at: /repo/src/rate.ts (file state is current in your context)",
      toolUseResult: { type: "update", filePath: "/repo/src/rate.ts", content: body, originalFile: "old\n" },
    },
  ).join("\n");

  const [use, result] = blocks(raw);

  assert.deepEqual(result?.content, {
    tool: "Write",
    file: "/repo/src/rate.ts",
    lines: 3,
    action: "overwrite",
  });
  // The text written stays on the call: an overwrite that never reaches the diff
  // is exactly the thing the reviewer cannot see anywhere else.
  assert.equal((use?.input as Record<string, unknown>).content, body);
  assert.ok(!("caller" in (use ?? {})));
});

test("Edit sends the patch once, and the call stops repeating it", () => {
  const raw = call(
    "t2",
    "Edit",
    { file_path: "/repo/src/rate.ts", old_string: "0.2", new_string: "0.25", replace_all: false },
    {
      content: "The file /repo/src/rate.ts has been updated successfully.",
      toolUseResult: {
        filePath: "/repo/src/rate.ts",
        oldString: "0.2",
        newString: "0.25",
        originalFile: "a".repeat(5000),
        structuredPatch: [
          { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-export const rate = 0.2;", "+export const rate = 0.25;"] },
        ],
      },
    },
  ).join("\n");

  const [use, result] = blocks(raw);
  const content = result?.content as Record<string, unknown>;

  assert.equal(content.tool, "Edit");
  assert.equal(content.file, "/repo/src/rate.ts");
  assert.equal(content.patch, "@@ -1,1 +1,1 @@\n-export const rate = 0.2;\n+export const rate = 0.25;");
  assert.deepEqual(use?.input, { file_path: "/repo/src/rate.ts" });
});

test("Edit falls back to the plain result when no patch came back", () => {
  const raw = call(
    "t3",
    "Edit",
    { file_path: "/repo/a.ts", old_string: "a", new_string: "b" },
    { content: "ok", toolUseResult: { filePath: "/repo/a.ts" } },
  ).join("\n");

  const [use, result] = blocks(raw);

  assert.deepEqual(result?.content, { tool: "Edit", file: "/repo/a.ts", output: "ok" });
  // Nothing else carries the change, so the call keeps its strings.
  assert.equal((use?.input as Record<string, unknown>).new_string, "b");
});

test("Read keeps the path and the size, and stays where it was", () => {
  const raw = [
    ...call(
      "t4",
      "Read",
      { file_path: "/repo/src/rate.ts" },
      {
        content: "1\texport const rate = 0.2;",
        toolUseResult: {
          type: "text",
          file: { filePath: "/repo/src/rate.ts", content: "x".repeat(4000), numLines: 40, totalLines: 120 },
        },
      },
    ),
    ...call("t5", "Edit", { file_path: "/repo/src/rate.ts" }, { content: "ok", toolUseResult: {} }),
  ].join("\n");

  const found = blocks(raw).map((block) => (block.content as { tool?: string })?.tool ?? block.name);

  assert.deepEqual(found, ["Read", "Read", "Edit", "Edit"], "read before edit of the same file");
  assert.deepEqual((blocks(raw)[1] as { content: unknown }).content, {
    tool: "Read",
    file: "/repo/src/rate.ts",
    lines: 120,
  });
});

test("Bash is clipped at both ends, so the last line of a test run survives", () => {
  const stdout = `running tests\n${"noise\n".repeat(5000)}FAILED 1 of 40`;
  const raw = call(
    "t6",
    "Bash",
    { command: "npm test" },
    { content: stdout, toolUseResult: { stdout, stderr: "warn: deprecated", interrupted: false } },
  ).join("\n");

  const content = blocks(raw)[1]?.content as Record<string, string>;

  assert.equal(content.tool, "Bash");
  assert.ok(content.stdout.startsWith("running tests"));
  assert.ok(content.stdout.endsWith("FAILED 1 of 40"));
  assert.ok(content.stdout.includes("characters cut"));
  assert.ok(content.stdout.length < stdout.length / 4);
  assert.equal(content.stderr, "warn: deprecated");
});

test("a failed call is flagged and never clipped", () => {
  const output = `Exit code 2\n${"stack frame\n".repeat(2000)}error TS2339: property missing`;
  const raw = call("t7", "Bash", { command: "npx tsc" }, { content: output, isError: true }).join("\n");

  const content = blocks(raw)[1]?.content as Record<string, unknown>;

  assert.deepEqual(content, { tool: "Bash", isError: true, output });
});

test("thinking survives, its signature does not", () => {
  const raw = JSON.stringify({
    type: "assistant",
    uuid: "u1",
    message: {
      role: "assistant",
      content: [{ type: "thinking", thinking: "the rounding is off by a cent", signature: "x".repeat(3000) }],
    },
  });

  const trimmed = trimForModel(raw).transcript;

  assert.ok(trimmed.includes("off by a cent"));
  assert.ok(!trimmed.includes("signature"));
  assert.ok(trimmed.length < 200);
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
  assert.throws(() => parseDeepResponse({ signals: [{ ...signal(), files: undefined }] }));
  assert.throws(() => parseDeepResponse({ signals: [signal({ category: "vibes" })] }));
  assert.throws(() => parseDeepResponse({}));
});

test("a destructive command may name no file, because it changed none", () => {
  const parsed = parseDeepResponse({
    signals: [signal({ category: "destructive_command", files: [], diffLine: null })],
  });

  assert.deepEqual(parsed.signals[0]?.files, []);
});

test("an oversized diff is cut between files, not through one", () => {
  const file = (name: string) =>
    `diff --git a/${name} b/${name}\n@@ -1 +1 @@\n-old line here\n+new line here\n`;
  const diff = file("src/a.ts") + file("src/b.ts") + file("src/c.ts");

  const cut = truncateDiff(diff, diff.length - 10);
  assert.equal(cut.truncated, true);
  assert.ok(cut.text.includes(file("src/b.ts").trimEnd()), "whole files survive");
  assert.ok(!cut.text.includes("src/c.ts"), "the file that did not fit is gone entirely");
});

test("an oversized diff is cut and flagged", () => {
  const short = truncateDiff("diff --git a/x b/x", 100);
  const long = truncateDiff("d".repeat(200), 100);

  assert.deepEqual(short, { text: "diff --git a/x b/x", truncated: false });
  assert.equal(long.truncated, true);
  assert.ok(long.text.startsWith("d".repeat(100)));
  assert.ok(long.text.endsWith("[diff truncated]"));
});

test("a pasted screenshot reaches the model as a word, not as base64", () => {
  const raw = [
    JSON.stringify({
      type: "user",
      uuid: "u1",
      message: {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(50_000) } },
          { type: "text", text: "the button is misaligned here" },
        ],
      },
    }),
  ].join("\n");

  const trimmed = trimForModel(raw).transcript;
  assert.ok(!trimmed.includes("AAAA"), "the bytes are gone");
  assert.ok(trimmed.includes("the button is misaligned here"), "what the user said stays");
  assert.match(trimmed, /"source":\{"omitted":"image\/png"\}/);
});

test("an image read from disk comes back named rather than decoded", () => {
  const raw = call(
    "t20",
    "Read",
    { file_path: "/repo/docs/hero.png" },
    {
      content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "B".repeat(20_000) } }],
      toolUseResult: { type: "image", file: { filePath: "/repo/docs/hero.png" } },
    },
  ).join("\n");

  const trimmed = trimForModel(raw).transcript;
  assert.ok(!trimmed.includes("BBBB"));
  const [, result] = blocks(raw);
  assert.deepEqual(result?.content, { tool: "Read", file: "/repo/docs/hero.png", omitted: "asset" });
});

test("a lock file's body reaches the model from neither the call nor the result", () => {
  const body = '{"lockfileVersion":3,"packages":{}}\n'.repeat(400);
  const raw = [
    ...call(
      "t9",
      "Write",
      { file_path: "/repo/package-lock.json", content: body },
      {
        content: "File created successfully at: /repo/package-lock.json",
        toolUseResult: { type: "update", filePath: "/repo/package-lock.json", content: body },
      },
    ),
    ...call(
      "t10",
      "Edit",
      { file_path: "/repo/Cargo.lock", old_string: 'version = "1.0"', new_string: 'version = "1.1"' },
      {
        content: "The file /repo/Cargo.lock has been updated successfully.",
        toolUseResult: {
          filePath: "/repo/Cargo.lock",
          structuredPatch: [
            { oldStart: 9, oldLines: 1, newStart: 9, newLines: 1, lines: ['-version = "1.0"', '+version = "1.1"'] },
          ],
        },
      },
    ),
  ].join("\n");

  const trimmed = trimForModel(raw).transcript;
  assert.ok(!trimmed.includes("lockfileVersion"), "the written lock file never reaches the prompt");
  assert.ok(!trimmed.includes('version = \\"1.1\\"'), "neither does its patch");

  const [write, writeResult, edit, editResult] = blocks(raw);
  assert.deepEqual(write?.input, { file_path: "/repo/package-lock.json" });
  assert.deepEqual(edit?.input, { file_path: "/repo/Cargo.lock" });
  // The file and the fact that it moved survive: stage 2 still has to see that
  // a dependency change happened, just not all twelve thousand lines of it.
  assert.deepEqual(writeResult?.content, {
    tool: "Write",
    file: "/repo/package-lock.json",
    omitted: "lockfile",
  });
  assert.deepEqual(editResult?.content, {
    tool: "Edit",
    file: "/repo/Cargo.lock",
    omitted: "lockfile",
  });
});

test("the deep prompt names no directory on the developer's machine", () => {
  // A transcript reaches this stage through `storage.ts:readTranscript`, which
  // is where masking happens — the gateway is a third party, so the prompt is
  // as far outside the machine as a published comment is.
  const cwd = "/home/alice/work/isy";
  const raw = [
    JSON.stringify({
      type: "assistant",
      uuid: "a1",
      cwd,
      message: {
        role: "assistant",
        content: [
          { type: "tool_use", id: "t1", name: "Edit", input: { file_path: `${cwd}/src/a.ts` } },
        ],
      },
    }),
    JSON.stringify({
      type: "user",
      uuid: "u1",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }],
      },
      toolUseResult: {
        filePath: `${cwd}/src/a.ts`,
        stdout: `FAIL ${cwd}/src/a.test.ts:3:1`,
      },
    }),
  ].join("\n");

  const input = buildDeepInput(
    [
      {
        sessionId: "s1",
        raw: maskTranscript(raw),
        // Stage 0 runs on the transcript this stage was handed, so a candidate
        // is already as relative as the records it was found in.
        candidates: [candidate()],
      },
    ],
    DIFF,
    TRIAGE,
  );

  const prompt = JSON.stringify({ diff: input.diff, sessions: input.sessions });
  assert.doesNotMatch(prompt, /\/home\/|\/Users\/|C:\\\\Users/);
  assert.match(prompt, /src\/a\.ts/);
});
