import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { runCascade } from "../cascade.js";
import type { LlmProvider, LlmResponse } from "../llm.js";

const log = { info() {}, warn() {}, error() {} } as never;

function record(index: number, role: string, content: unknown[]): string {
  return JSON.stringify({
    type: role,
    uuid: `uuid-${index}`,
    parentUuid: index === 0 ? null : `uuid-${index - 1}`,
    sessionId: "session-1",
    timestamp: new Date(Date.UTC(2026, 7, 17, 12, index)).toISOString(),
    message: { role, content },
  });
}

/** Long enough for the volume gate, with one edit and one dependency install. */
function transcriptWithCandidate(): string {
  const lines = [
    record(0, "assistant", [
      {
        type: "tool_use",
        id: "tool-1",
        name: "Edit",
        input: { file_path: "src/pay.ts", old_string: "a", new_string: "b" },
      },
    ]),
    record(1, "assistant", [
      { type: "tool_use", id: "tool-2", name: "Bash", input: { command: "npm install left-pad" } },
    ]),
  ];
  for (let index = 2; index < 25; index += 1) {
    lines.push(record(index, "assistant", [{ type: "text", text: `step ${index}` }]));
  }
  return lines.join("\n");
}

/** Too short for the volume gate: stage 0 rejects it outright (§7.2). */
function shortTranscript(): string {
  return [
    record(0, "assistant", [
      {
        type: "tool_use",
        id: "tool-1",
        name: "Edit",
        input: { file_path: "src/pay.ts", old_string: "a", new_string: "b" },
      },
    ]),
  ].join("\n");
}

async function sessionRow(id: string, transcript: string): Promise<never> {
  const dir = await mkdtemp(join(tmpdir(), "isy-cascade-"));
  const rawPath = join(dir, `${id}.jsonl.gz`);
  await writeFile(rawPath, gzipSync(Buffer.from(transcript, "utf8")));
  return { id, rawPath } as never;
}

function provider(json: unknown, calls: { count: number }): LlmProvider {
  return {
    async complete(): Promise<LlmResponse> {
      calls.count += 1;
      return { json, tokensIn: 1200, tokensOut: 40, costUsd: 0.0001 };
    },
  };
}

test("no stage 0 candidates means silence, and the model is never called", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s1", shortTranscript())];

  const result = await runCascade(sessions, provider({}, calls), log);

  assert.equal(result.stage, "heuristics");
  assert.equal(result.outcome, "silent");
  assert.equal(result.proceedToDeep, false);
  assert.deepEqual(result.sessionIds, ["s1"]);
  assert.equal(calls.count, 0);
});

test("a declining triage stays silent and still records what it cost", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s2", transcriptWithCandidate())];

  const result = await runCascade(
    sessions,
    provider(
      { worth_deep_analysis: false, reason: "the dependency fits the task", likely_categories: [] },
      calls,
    ),
    log,
  );

  assert.equal(result.stage, "flash");
  assert.equal(result.outcome, "silent");
  assert.equal(result.proceedToDeep, false);
  // The exact count belongs to the stage 0 detectors: what matters here is that
  // candidates existed, so stage 1 got to run.
  assert.ok(result.candidates >= 1);
  assert.equal(result.tokensIn, 1200);
  assert.equal(result.costUsd, 0.0001);
  assert.equal(calls.count, 1);
});

test("an approving triage hands the pull request to stage 2", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s3", transcriptWithCandidate())];

  const result = await runCascade(
    sessions,
    provider(
      {
        worth_deep_analysis: true,
        reason: "a package landed with no sign it was needed",
        likely_categories: ["external_dependency"],
      },
      calls,
    ),
    log,
  );

  assert.equal(result.proceedToDeep, true);
  assert.equal(result.triage?.likely_categories[0], "external_dependency");
});

test("a garbled triage response fails the job", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s4", transcriptWithCandidate())];

  await assert.rejects(
    runCascade(sessions, provider({ worth_deep_analysis: "maybe" }, calls), log),
    (error: Error & { stage?: string }) => error.stage === "flash",
  );
});

test("a session whose raw transcript is gone is dropped, not fatal", async () => {
  const calls = { count: 0 };
  const missing = { id: "s5", rawPath: join(tmpdir(), "isy-does-not-exist.jsonl.gz") } as never;
  const sessions = [missing, await sessionRow("s6", shortTranscript())];

  const result = await runCascade(sessions, provider({}, calls), log);

  assert.deepEqual(result.sessionIds, ["s6"]);
});
