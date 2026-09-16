import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLines } from "isy/parser";
import { maskTranscript } from "../mask.js";
import { runStage0 } from "isy/stage0";
import type { ParsedSession } from "isy/types";
import type { LlmRequest } from "../llm.js";
import {
  MAX_THINKING_BLOCK_CHARS,
  TRIAGE_SCHEMA,
  buildTriageInput,
  parseTriageResponse,
  runStage1,
  triageModel,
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

test("an oversized thinking block is cut to its opening, and no block is dropped for coming late", () => {
  const parsed = session("x".repeat(MAX_THINKING_BLOCK_CHARS * 2));
  const entries = Array.from({ length: 40 }, () => ({
    session: parsed,
    stage0: runStage0(parsed),
  }));
  const input = buildTriageInput(entries);

  const first = input.sessions[0]!.thinking[0]!;
  assert.ok(first.length < MAX_THINKING_BLOCK_CHARS + 20);
  assert.ok(first.endsWith("[truncated]"));
  // A budget used to hand the earliest sessions every block and the last ones none.
  assert.equal(input.sessions[39]!.thinking.length, 1);
});

test("triage reads every call of a long session, not its first hours", () => {
  const calls = Array.from({ length: 350 }, (_, n) =>
    record(n, "assistant", [
      { type: "tool_use", id: `tool-${n}`, name: "Read", input: { file_path: `src/f${n}.ts` } },
    ]),
  );
  const long = parseLines(calls);
  const [entry] = buildTriageInput([{ session: long, stage0: runStage0(long) }]).sessions;

  assert.equal(entry!.tools.length, 350);
  assert.equal(entry!.tools.at(-1)?.file, "src/f349.ts");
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

/**
 * The same work, long enough that the stage 0 volume gate lets it through: twenty
 * records, three of them path-less Globs, so it passes whether `isy` counts
 * length in records or in tool calls.
 */
function eligibleSession(): ParsedSession {
  const lines: string[] = [];
  const at = 20;
  for (let i = 0; i < at; i += 1) {
    const step =
      i < 3 ? { type: "tool_use", id: `look-${i}`, name: "Glob", input: { pattern: "*" } } : { type: "text", text: `step ${i}` };
    lines.push(record(i, "assistant", [step]));
  }
  lines.push(
    record(at, "assistant", [
      {
        type: "tool_use",
        id: "tool-1",
        name: "Edit",
        input: {
          file_path: "tests/test_rounding.py",
          old_string: "assert cents == 1\nassert remainder == 0",
          new_string: "assert cents == 1",
        },
      },
    ]),
    record(at + 1, "user", [{ type: "tool_result", tool_use_id: "tool-1", content: SECRET }]),
  );
  return parseLines(lines);
}

test("the candidates stage 0 found are what the triage is asked about", () => {
  const parsed = eligibleSession();
  const input = buildTriageInput([{ session: parsed, stage0: runStage0(parsed) }]);
  const candidate = input.sessions[0]!.candidates[0];

  assert.equal(candidate?.category, "test_modified_to_pass");
  assert.equal(candidate?.filePath, "tests/test_rounding.py");
  assert.ok((candidate?.weight ?? 0) > 0);
  assert.match(candidate?.detail ?? "", /assertions removed/);
  assert.equal(input.sessions[0]!.eligible, true);
});

test("a session the heuristics threw out still says so, rather than going missing", () => {
  // Too short for the volume gate. The model is told the session exists and why
  // it is empty, so an empty candidate list is not read as a clean session.
  const parsed = session();
  const input = buildTriageInput([{ session: parsed, stage0: runStage0(parsed) }]);

  assert.equal(input.sessions.length, 1);
  assert.equal(input.sessions[0]!.eligible, false);
  assert.equal(input.sessions[0]!.reason, "too-short");
  assert.deepEqual(input.sessions[0]!.candidates, []);
});

test("the triage call carries the schema, so the gateway answers in shape", async () => {
  const parsed = eligibleSession();
  const input = buildTriageInput([{ session: parsed, stage0: runStage0(parsed) }]);

  // `triageModel` has no default any more: the id is the operator's, and the
  // assertion below is that the request carries whatever it is.
  process.env.ISY_MODEL_TRIAGE = "test/triage-model";

  let sent: LlmRequest | undefined;
  const { triage } = await runStage1(input, {
    async complete(request) {
      sent = request;
      return {
        json: { worth_deep_analysis: true, reason: "an assertion went missing", likely_categories: [] },
        tokensIn: 10,
        tokensOut: 5,
        costUsd: 0,
      };
    },
  });

  assert.equal(sent?.model, triageModel());
  assert.equal(sent?.responseSchema, TRIAGE_SCHEMA);
  assert.match(sent?.user ?? "", /test_modified_to_pass/);
  assert.equal(triage.worth_deep_analysis, true);
});

test("the triage input names no directory on the developer's machine", () => {
  const cwd = "/home/alice/work/isy";
  const raw = [
    record(0, "assistant", [
      {
        type: "tool_use",
        id: "tool-1",
        name: "Edit",
        input: { file_path: `${cwd}/tests/test_rounding.py`, old_string: "assert x", new_string: "" },
      },
    ]),
    record(1, "user", [{ type: "tool_result", tool_use_id: "tool-1", content: "ok" }]),
  ].join("\n");

  const masked = maskTranscript(`${JSON.stringify({ type: "user", cwd })}\n${raw}`);
  const parsed = parseLines(masked.split("\n"));
  const input = buildTriageInput([{ session: parsed, stage0: runStage0(parsed) }]);

  const serialized = JSON.stringify(input);
  assert.doesNotMatch(serialized, /\/home\/|\/Users\/|C:\\\\Users/);
  // The file is still named — masking is not deletion.
  assert.match(serialized, /tests\/test_rounding\.py/);
});
