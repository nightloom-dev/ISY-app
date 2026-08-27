import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLines } from "isy/parser";
import type { ParsedSession } from "isy/types";
import { buildEvidence } from "../evidence.js";

let clock = 0;

function stamp(): string {
  clock += 60_000;
  return new Date(Date.UTC(2026, 7, 25, 12, 40) + clock).toISOString();
}

function use(uuid: string, name: string, input: Record<string, unknown>): string {
  return JSON.stringify({
    type: "assistant",
    uuid,
    timestamp: stamp(),
    message: { role: "assistant", content: [{ type: "tool_use", id: `t-${uuid}`, name, input }] },
  });
}

function result(uuid: string, forUuid: string, isError = false): string {
  return JSON.stringify({
    type: "user",
    uuid,
    timestamp: stamp(),
    message: {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: `t-${forUuid}`, is_error: isError, content: "output" },
      ],
    },
  });
}

function say(uuid: string, text: string): string {
  return JSON.stringify({
    type: "assistant",
    uuid,
    timestamp: stamp(),
    message: { role: "assistant", content: [{ type: "text", text }] },
  });
}

function session(lines: string[]): ParsedSession {
  clock = 0;
  return parseLines(lines);
}

test("the trail is the tool calls leading up to the anchored record", () => {
  const parsed = session([
    use("u1", "Read", { file_path: "src/worker.rs" }),
    result("r1", "u1"),
    use("u2", "Edit", { file_path: "src/worker.rs", old_string: "a", new_string: "b" }),
    result("r2", "u2"),
    use("u3", "Bash", { command: "cargo test --lib sweep" }),
    result("r3", "u3", true),
    say("u4", "The sweep worker has no dedicated test."),
    use("u5", "Bash", { command: "cargo build" }),
  ]);

  const evidence = buildEvidence(parsed, "u4");
  assert.ok(evidence);
  assert.equal(evidence.anchorIndex, 6);
  assert.deepEqual(evidence.steps, [
    { i: 0, tool: "Read", detail: "src/worker.rs", at: parsed.records[0]?.timestamp },
    { i: 2, tool: "Edit", detail: "src/worker.rs", at: parsed.records[2]?.timestamp },
    {
      i: 4,
      tool: "Bash",
      detail: "cargo test --lib sweep",
      failed: true,
      at: parsed.records[4]?.timestamp,
    },
  ]);
  // Calls made after the anchor belong to later work, not to this signal.
  assert.equal(evidence.endedAt, parsed.records[6]?.timestamp);
  assert.equal(evidence.startedAt, parsed.records[0]?.timestamp);
  // Nothing was cut: the trail is the whole run, and says so by omitting the head.
  assert.equal(evidence.omitted, 0);
});

test("only the last few calls are kept, and the anchor may be one of them", () => {
  const lines = Array.from({ length: 8 }, (_, n) => use(`u${n}`, "Bash", { command: `step ${n}` }));
  const parsed = session(lines);

  const evidence = buildEvidence(parsed, "u7");
  assert.ok(evidence);
  assert.equal(evidence.steps.length, 5);
  assert.deepEqual(
    evidence.steps.map((step) => step.detail),
    ["step 3", "step 4", "step 5", "step 6", "step 7"],
  );
  // The anchor is a tool call here, so the trail ends on it rather than past it.
  assert.equal(evidence.anchorIndex, evidence.steps.at(-1)?.i);
  // The three calls the window dropped are counted, so the report can say the
  // trail starts mid-run instead of letting it read as the whole session.
  assert.equal(evidence.omitted, 3);
});

test("a long command is clipped to one line", () => {
  const command = `echo ${"x".repeat(200)}\nsecond line`;
  const parsed = session([use("u1", "Bash", { command }), say("u2", "done")]);

  const detail = buildEvidence(parsed, "u2")?.steps[0]?.detail ?? "";
  assert.equal(detail.length, 120);
  assert.ok(detail.endsWith("…"));
  assert.ok(!detail.includes("\n"));
});

test("an anchor with nothing behind it yields no trail at all", () => {
  const parsed = session([say("u1", "starting"), use("u2", "Read", { file_path: "a.rs" })]);

  // A uuid from another session: the report prints the note without a trail
  // rather than inventing one from whatever this session happened to contain.
  assert.equal(buildEvidence(parsed, "nope"), undefined);
  assert.equal(buildEvidence(parsed, "u1"), undefined);
});
