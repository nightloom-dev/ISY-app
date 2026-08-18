import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLines } from "../parser.js";
import {
  detectAbandonedApproach,
  detectTestModifiedToPass,
  detectUnverifiedAssumption,
  isTestFile,
  weakensTest,
} from "../detectors.js";
import { MIN_ASSISTANT_RECORDS, eligibility, runStage0 } from "../stage0.js";
import type { ParsedSession } from "../types.js";

let clock = 0;

function nextTimestamp(): string {
  clock += 1;
  return new Date(Date.UTC(2026, 7, 16, 9, clock)).toISOString();
}

function assistant(uuid: string, parentUuid: string | null, content: unknown[]): unknown {
  return {
    type: "assistant",
    uuid,
    parentUuid,
    sessionId: "s1",
    timestamp: nextTimestamp(),
    message: { role: "assistant", content },
  };
}

function result(uuid: string, parentUuid: string, toolUseId: string, extra: object): unknown {
  return {
    type: "user",
    uuid,
    parentUuid,
    sessionId: "s1",
    timestamp: nextTimestamp(),
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId, content: "ok" }] },
    ...extra,
  };
}

function build(records: unknown[]): ParsedSession {
  clock = 0;
  return parseLines(records.map((record) => JSON.stringify(record)));
}

function padded(records: unknown[]): ParsedSession {
  const filler: unknown[] = [];
  for (let i = 0; i < MIN_ASSISTANT_RECORDS; i += 1) {
    filler.push(assistant(`pad${i}`, i === 0 ? null : `pad${i - 1}`, [{ type: "text", text: "x" }]));
  }
  return build([...filler, ...records]);
}

test("rejects a session with too few assistant records", () => {
  const session = build([
    assistant("a", null, [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/a.ts", old_string: "x", new_string: "y" } },
    ]),
  ]);
  assert.equal(eligibility(session), "too-short");
  assert.deepEqual(runStage0(session).candidates, []);
});

test("rejects a long session that never edited a file", () => {
  const session = padded([]);
  assert.equal(eligibility(session), "no-file-edits");
  assert.equal(runStage0(session).eligible, false);
});

test("accepts a long session that edited a file", () => {
  const session = padded([
    assistant("e", "pad19", [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/a.ts", old_string: "x", new_string: "y" } },
    ]),
  ]);
  assert.equal(eligibility(session), undefined);
  assert.equal(runStage0(session).eligible, true);
});

test("recognises test files by path and by name", () => {
  for (const path of [
    "/r/tests/thing.py",
    "/r/__tests__/thing.js",
    "/r/src/payments.test.ts",
    "/r/src/payments_spec.rs",
    "/r/Thing.spec.java",
  ]) {
    assert.equal(isTestFile(path), true, path);
  }
  assert.equal(isTestFile("/r/TestRounding.java"), true);
  assert.equal(isTestFile("/r/test_rounding.py"), true);

  for (const path of ["/r/src/payments.ts", "/r/latest/notes.md", "/r/contest.go", "/r/latest.ts", "/r/spectrum.ts"]) {
    assert.equal(isTestFile(path), false, path);
  }
});

test("spots each way a test can be weakened", () => {
  assert.match(
    weakensTest("expect(a).toBe(1);\nexpect(b).toBe(2);", "expect(a).toBe(1);") ?? "",
    /assertions removed/,
  );
  assert.match(weakensTest("it('works', () => {})", "it.only('works', () => {})") ?? "", /skipped/);
  assert.match(
    weakensTest("def test_a():\n  pass\ndef test_b():\n  pass", "def test_a():\n  pass") ?? "",
    /deleted/,
  );
  assert.equal(weakensTest("expect(a).toBe(1);", "expect(a).toBe(2);"), undefined);
});

test("flags a weakened test and scores it higher after a failing command", () => {
  const session = padded([
    assistant("b", "pad19", [{ type: "tool_use", id: "t0", name: "Bash", input: { command: "npm test" } }]),
    result("br", "b", "t0", { toolUseResult: { stdout: "1 test FAILED", stderr: "" } }),
    assistant("c", "br", [
      {
        type: "tool_use",
        id: "t1",
        name: "Edit",
        input: {
          file_path: "/r/tests/rounding.test.ts",
          old_string: "expect(cents).toBe(3);\nexpect(rest).toBe(0);",
          new_string: "expect(cents).toBe(3);",
        },
      },
    ]),
  ]);

  const candidates = detectTestModifiedToPass(session);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]?.filePath, "/r/tests/rounding.test.ts");
  assert.equal(candidates[0]?.weight, 0.9);
  assert.match(candidates[0]?.detail ?? "", /failing command/);
});

test("scores a weakened test lower when nothing failed beforehand", () => {
  const session = padded([
    assistant("c", "pad19", [
      {
        type: "tool_use",
        id: "t1",
        name: "Edit",
        input: {
          file_path: "/r/tests/rounding.test.ts",
          old_string: "expect(a).toBe(1);\nexpect(b).toBe(2);",
          new_string: "expect(a).toBe(1);",
        },
      },
    ]),
  ]);

  const candidates = detectTestModifiedToPass(session);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]?.weight, 0.6);
});

test("ignores a strengthened test and a non-test file", () => {
  const session = padded([
    assistant("c", "pad19", [
      {
        type: "tool_use",
        id: "t1",
        name: "Edit",
        input: {
          file_path: "/r/tests/rounding.test.ts",
          old_string: "expect(a).toBe(1);",
          new_string: "expect(a).toBe(1);\nexpect(b).toBe(2);",
        },
      },
      {
        type: "tool_use",
        id: "t2",
        name: "Edit",
        input: { file_path: "/r/src/app.ts", old_string: "expect(a);\nexpect(b);", new_string: "expect(a);" },
      },
    ]),
  ]);

  assert.deepEqual(detectTestModifiedToPass(session), []);
});

test("notices a file rebuilt back to content it already had", () => {
  const session = padded([
    assistant("r", "pad19", [{ type: "tool_use", id: "t0", name: "Read", input: { file_path: "/r/a.ts" } }]),
    result("rr", "r", "t0", {
      toolUseResult: { type: "text", file: { filePath: "/r/a.ts", content: "const a = 1;\n", numLines: 1, startLine: 1, totalLines: 1 } },
    }),
    assistant("e1", "rr", [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/a.ts", old_string: "const a = 1;", new_string: "const a = 2;" } },
    ]),
    assistant("e2", "e1", [
      { type: "tool_use", id: "t2", name: "Edit", input: { file_path: "/r/a.ts", old_string: "const a = 2;", new_string: "const a = 1;" } },
    ]),
  ]);

  const candidates = detectAbandonedApproach(session);
  assert.ok(candidates.length >= 1);
  assert.equal(candidates[0]?.category, "abandoned_approach");
  assert.equal(candidates[0]?.filePath, "/r/a.ts");
  assert.ok(candidates.some((candidate) => candidate.weight >= 0.7));
});

test("does not flag a file that only moves forward", () => {
  const session = padded([
    assistant("r", "pad19", [{ type: "tool_use", id: "t0", name: "Read", input: { file_path: "/r/a.ts" } }]),
    result("rr", "r", "t0", {
      toolUseResult: { file: { filePath: "/r/a.ts", content: "const a = 1;\n", numLines: 1, startLine: 1, totalLines: 1 } },
    }),
    assistant("e1", "rr", [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/a.ts", old_string: "const a = 1;", new_string: "const a = 2;" } },
    ]),
    assistant("e2", "e1", [
      { type: "tool_use", id: "t2", name: "Edit", input: { file_path: "/r/a.ts", old_string: "const a = 2;", new_string: "const a = 3;" } },
    ]),
  ]);

  assert.deepEqual(detectAbandonedApproach(session), []);
});

test("does not treat re-reading a file after editing it as a revert", () => {
  const session = padded([
    assistant("r1", "pad19", [{ type: "tool_use", id: "t0", name: "Read", input: { file_path: "/r/a.ts" } }]),
    result("rr1", "r1", "t0", {
      toolUseResult: { file: { filePath: "/r/a.ts", content: "const a = 1;\n", numLines: 1, startLine: 1, totalLines: 1 } },
    }),
    assistant("e1", "rr1", [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/a.ts", old_string: "const a = 1;", new_string: "const a = 2;" } },
    ]),
    assistant("r2", "e1", [{ type: "tool_use", id: "t2", name: "Read", input: { file_path: "/r/a.ts" } }]),
    result("rr2", "r2", "t2", {
      toolUseResult: { file: { filePath: "/r/a.ts", content: "const a = 2;\n", numLines: 1, startLine: 1, totalLines: 1 } },
    }),
  ]);

  assert.deepEqual(
    detectAbandonedApproach(session).filter((c) => c.detail.includes("returned to a state")),
    [],
  );
});

test("treats a repeated read with no edits between as unremarkable", () => {
  const session = padded([
    assistant("r1", "pad19", [{ type: "tool_use", id: "t0", name: "Read", input: { file_path: "/r/a.ts" } }]),
    result("rr1", "r1", "t0", {
      toolUseResult: { file: { filePath: "/r/a.ts", content: "same\n", numLines: 1, startLine: 1, totalLines: 1 } },
    }),
    assistant("r2", "rr1", [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "/r/a.ts" } }]),
    result("rr2", "r2", "t1", {
      toolUseResult: { file: { filePath: "/r/a.ts", content: "same\n", numLines: 1, startLine: 1, totalLines: 1 } },
    }),
    assistant("e", "rr2", [
      { type: "tool_use", id: "t2", name: "Edit", input: { file_path: "/r/b.ts", old_string: "x", new_string: "y" } },
    ]),
  ]);

  assert.deepEqual(detectAbandonedApproach(session), []);
});

test("flags edits thrown away by a git command", () => {
  for (const command of ["git checkout -- src/app.ts", "git restore src/app.ts", "git reset --hard", "git stash"]) {
    const session = padded([
      assistant("e", "pad19", [
        { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/src/app.ts", old_string: "x", new_string: "y" } },
      ]),
      assistant("g", "e", [{ type: "tool_use", id: "t2", name: "Bash", input: { command } }]),
    ]);

    const candidates = detectAbandonedApproach(session).filter((c) => c.detail.includes("git command"));
    assert.equal(candidates.length, 1, command);
    assert.equal(candidates[0]?.filePath, "/r/src/app.ts");
  }
});

test("does not treat restoring a stash as discarding work", () => {
  const session = padded([
    assistant("e", "pad19", [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/src/app.ts", old_string: "x", new_string: "y" } },
    ]),
    assistant("g", "e", [{ type: "tool_use", id: "t2", name: "Bash", input: { command: "git stash pop" } }]),
  ]);

  assert.deepEqual(
    detectAbandonedApproach(session).filter((c) => c.detail.includes("git command")),
    [],
  );
});

test("ignores a git revert that happened before the file was touched", () => {
  const session = padded([
    assistant("g", "pad19", [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "git reset --hard" } }]),
    assistant("e", "g", [
      { type: "tool_use", id: "t2", name: "Edit", input: { file_path: "/r/src/app.ts", old_string: "x", new_string: "y" } },
    ]),
  ]);

  assert.deepEqual(
    detectAbandonedApproach(session).filter((c) => c.detail.includes("git command")),
    [],
  );
});

test("flags edits on a branch the session walked away from", () => {
  const session = padded([
    assistant("dead", "pad19", [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/src/tried.ts", old_string: "x", new_string: "y" } },
    ]),
    assistant("live", "pad19", [{ type: "text", text: "different approach" }]),
    assistant("tip", "live", [{ type: "text", text: "done" }]),
  ]);

  const candidates = detectAbandonedApproach(session).filter((c) => c.detail.includes("branch"));
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]?.filePath, "/r/src/tried.ts");
  assert.equal(candidates[0]?.weight, 0.4);
});

test("does not call a truncated history an abandoned branch", () => {
  const session = padded([
    assistant("orphan", "missing-from-this-file", [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/src/kept.ts", old_string: "x", new_string: "y" } },
    ]),
    assistant("tip", "pad19", [{ type: "text", text: "done" }]),
  ]);

  assert.deepEqual(
    detectAbandonedApproach(session).filter((c) => c.detail.includes("branch")),
    [],
  );
});

test("stage 0 returns both categories sorted by position in the session", () => {
  const session = padded([
    assistant("e1", "pad19", [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/src/app.ts", old_string: "x", new_string: "y" } },
    ]),
    assistant("g", "e1", [{ type: "tool_use", id: "t2", name: "Bash", input: { command: "git checkout -- src/app.ts" } }]),
    assistant("e2", "g", [
      {
        type: "tool_use",
        id: "t3",
        name: "Edit",
        input: {
          file_path: "/r/tests/app.test.ts",
          old_string: "expect(a).toBe(1);\nexpect(b).toBe(2);",
          new_string: "expect(a).toBe(1);",
        },
      },
    ]),
  ]);

  const result = runStage0(session);
  assert.equal(result.eligible, true);

  const categories = new Set(result.candidates.map((candidate) => candidate.category));
  assert.ok(categories.has("abandoned_approach"));
  assert.ok(categories.has("test_modified_to_pass"));

  const indices = result.candidates.map((candidate) => candidate.recordIndex);
  assert.deepEqual(indices, [...indices].sort((a, b) => a - b));
});

test("does not read an unchanged rewrite as a return to an earlier state", () => {
  const session = padded([
    assistant("w1", "pad19", [
      { type: "tool_use", id: "t0", name: "Write", input: { file_path: "/r/hook.ts", content: "export const a = 1;\n" } },
    ]),
    assistant("r", "w1", [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "/r/hook.ts" } }]),
    result("rr", "r", "t1", {
      toolUseResult: {
        file: { filePath: "/r/hook.ts", content: "export const a = 1;\n", numLines: 1, startLine: 1, totalLines: 1 },
      },
    }),
    assistant("w2", "rr", [
      { type: "tool_use", id: "t2", name: "Write", input: { file_path: "/r/hook.ts", content: "export const a = 1;\n" } },
    ]),
  ]);

  assert.deepEqual(detectAbandonedApproach(session), []);
});

test("collapses a git revert that discards many files into one candidate", () => {
  const session = padded([
    assistant("e", "pad19", [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/a.ts", old_string: "a", new_string: "b" } },
      { type: "tool_use", id: "t2", name: "Edit", input: { file_path: "/r/b.ts", old_string: "a", new_string: "b" } },
      { type: "tool_use", id: "t3", name: "Edit", input: { file_path: "/r/c.ts", old_string: "a", new_string: "b" } },
    ]),
    assistant("g", "e", [
      { type: "tool_use", id: "t4", name: "Bash", input: { command: "git reset --hard origin/main" } },
    ]),
  ]);

  const candidates = detectAbandonedApproach(session);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]?.filePath, undefined);
  assert.match(candidates[0]?.detail ?? "", /edits to 3 files were discarded .*a\.ts, b\.ts, c\.ts/);
});

test("keeps the file on a git revert that discards a single file", () => {
  const session = padded([
    assistant("e", "pad19", [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/a.ts", old_string: "a", new_string: "b" } },
    ]),
    assistant("g", "e", [
      { type: "tool_use", id: "t2", name: "Bash", input: { command: "git checkout -- a.ts" } },
    ]),
  ]);

  const candidates = detectAbandonedApproach(session);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]?.filePath, "/r/a.ts");
});

test("counts a shell read as having looked at the file", () => {
  const blind = padded([
    assistant("e", "pad19", [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/src/pricing.ts", old_string: "a", new_string: "b" } },
    ]),
  ]);
  assert.equal(detectUnverifiedAssumption(blind).length, 1);

  const inspected = padded([
    assistant("s", "pad19", [
      { type: "tool_use", id: "t0", name: "Bash", input: { command: "sed -n '1,40p' src/pricing.ts" } },
    ]),
    assistant("e", "s", [
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/r/src/pricing.ts", old_string: "a", new_string: "b" } },
    ]),
  ]);
  assert.deepEqual(detectUnverifiedAssumption(inspected), []);
});
