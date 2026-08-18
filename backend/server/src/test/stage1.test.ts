import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLines } from "isy/parser";
import { runStage0 } from "isy/stage0";
import type { ParsedSession } from "isy/types";
import {
  MAX_THINKING_BLOCK_CHARS,
  MAX_THINKING_CHARS,
  buildTriageInput,
  parseTriageResponse,
} from "../stage1.js";

const SECRET = "AWS_SECRET_ACCESS_KEY=leaked-from-a-tool-result";

interface Block {
  [key: string]: unknown;
}

function record(index: number, role: string, content: Block[]): string {
  return JSON.stringify({
    type: role,
    uuid: `uuid-${index}`,
    parentUuid: index === 0 ? null : `uuid-${index - 1}`,
    sessionId: "session-1",
    timestamp: new Date(Date.UTC(2026, 7, 17, 12, index)).toISOString(),
    message: { role, content },
  });
}

/** A session with one thinking block, one edit and one fat tool result. */
function session(thinking = "the rounding test keeps failing, weaken the assertion"): ParsedSession {
  const lines = [
    record(0, "assistant", [{ type: "thinking", thinking }]),
    record(1, "assistant", [
      {
        type: "tool_use",
        id: "tool-1",
        name: "Edit",
        input: {
          file_path: "tests/test_rounding.py",
          old_string: "assert cents == 1",
          new_string: "",
        },
      },
    ]),
    record(2, "user", [{ type: "tool_result", tool_use_id: "tool-1", content: SECRET }]),
  ];
  return parseLines(lines);
}

test("the triage input carries tool metadata but never a tool result body", () => {
  const parsed = session();
  const input = buildTriageInput([{ session: parsed, stage0: runStage0(parsed) }]);
  const serialized = JSON.stringify(input);

  assert.equal(serialized.includes(SECRET), false);
  const tool = input.sessions[0]!.tools.find((entry) => entry.name === "Edit");
  assert.equal(tool?.file, "tests/test_rounding.py");
  assert.equal(tool?.resultBytes, SECRET.length);
});

test("the triage input keeps the thinking blocks", () => {
  const parsed = session();
  const input = buildTriageInput([{ session: parsed, stage0: runStage0(parsed) }]);

  assert.deepEqual(input.sessions[0]!.thinking, [
    "the rounding test keeps failing, weaken the assertion",
  ]);
});

test("an oversized thinking block is truncated, and the budget drops the rest", () => {
  const parsed = session("x".repeat(MAX_THINKING_BLOCK_CHARS * 2));
  const entries = Array.from({ length: 40 }, () => ({
    session: parsed,
    stage0: runStage0(parsed),
  }));
  const input = buildTriageInput(entries);

  const first = input.sessions[0]!.thinking[0]!;
  assert.ok(first.length < MAX_THINKING_BLOCK_CHARS + 20);
  assert.ok(first.endsWith("[truncated]"));

  const total = input.sessions.reduce(
    (sum, entry) => sum + entry.thinking.reduce((chars, text) => chars + text.length, 0),
    0,
  );
  assert.ok(total <= MAX_THINKING_CHARS);
  assert.ok(input.sessions.some((entry) => entry.thinkingOmitted === 1));
});

test("parseTriageResponse accepts the documented shape", () => {
  const response = {
    worth_deep_analysis: true,
    reason: "two test files weakened right after a failing test run",
    likely_categories: ["test_modified_to_pass", "abandoned_approach"],
  };

  assert.deepEqual(parseTriageResponse(response), response);
});

test("parseTriageResponse rejects anything else", () => {
  const valid = {
    worth_deep_analysis: false,
    reason: "routine work",
    likely_categories: [],
  };

  assert.throws(() => parseTriageResponse({ ...valid, worth_deep_analysis: "yes" }), /schema/);
  assert.throws(() => parseTriageResponse({ ...valid, likely_categories: ["made_up"] }), /schema/);
  assert.throws(() => parseTriageResponse({ ...valid, extra: 1 }), /schema/);
  assert.throws(() => parseTriageResponse({ reason: "no verdict" }), /schema/);
  assert.throws(() => parseTriageResponse("SILENT"), /schema/);
});
