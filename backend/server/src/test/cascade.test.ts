import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { deepWeightFloor, runCascade, stageSkipped } from "../cascade.js";
import { isPermanentLlmFailure } from "../llm.js";
import type { LlmProvider, LlmRequest, LlmResponse } from "../llm.js";

// The stages read the model id from the environment and no longer fall back to
// one: the provider below is a stub, so any id will do, but it has to exist.
process.env.ISY_MODEL_TRIAGE = "test/triage-model";
process.env.ISY_MODEL_DEEP = "test/deep-model";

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

/**
 * Long enough for the volume gate, with one edit and one dependency install. A
 * path-less Glob makes the third tool call, so it passes whether `isy` counts
 * length in records or in tool calls.
 */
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
    record(2, "assistant", [{ type: "tool_use", id: "tool-3", name: "Glob", input: { pattern: "*" } }]),
  ];
  for (let index = 3; index < 25; index += 1) {
    lines.push(record(index, "assistant", [{ type: "text", text: `step ${index}` }]));
  }
  return lines.join("\n");
}

/** Too short for the volume gate: stage 0 rejects it outright. */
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
  return { id, rawPath, contentHash: `sha256:${id}` } as never;
}

const DIFF = { text: "diff --git a/src/pay.ts b/src/pay.ts", truncated: false };

/** Counts the fetches so a silent pull request can be shown to cost none. */
function diffFetcher(fetches: { count: number }) {
  return async () => {
    fetches.count += 1;
    return DIFF;
  };
}

const APPROVING_TRIAGE = {
  worth_deep_analysis: true,
  reason: "a package landed with no sign it was needed",
  likely_categories: ["external_dependency"],
};

function signal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    category: "external_dependency",
    severity: "high",
    confidence: 0.85,
    title: "left-pad added mid-session",
    body: "A padding helper was installed for one call site that the standard library covers.",
    files: ["package.json"],
    diffLine: null,
    anchor: { sessionId: "session-1", i: 1, kind: "tool_use" },
    survivedToDiff: true,
    ...overrides,
  };
}

/** Answers the stages in order, so each call can carry its own response shape. */
function provider(responses: readonly unknown[], calls: { count: number }): LlmProvider {
  const queue = [...responses];
  return {
    async complete(): Promise<LlmResponse> {
      calls.count += 1;
      if (queue.length === 0) throw new Error("the cascade called the model more than expected");
      return { json: queue.shift(), tokensIn: 1200, tokensOut: 40, costUsd: 0.0001 };
    },
  };
}

test("no stage 0 candidates means silence, and nothing is fetched or called", async () => {
  const calls = { count: 0 };
  const fetches = { count: 0 };
  const sessions = [await sessionRow("s1", shortTranscript())];

  const result = await runCascade(sessions, provider([], calls), log, diffFetcher(fetches));

  assert.equal(result.stage, "heuristics");
  assert.equal(result.publish, false);
  assert.deepEqual(result.sessionIds, ["s1"]);
  assert.equal(calls.count, 0);
  // Stage 2 is the only consumer of the diff, and it never ran.
  assert.equal(fetches.count, 0);
});

test("a declining triage stays silent and still records what it cost", async () => {
  const calls = { count: 0 };
  const fetches = { count: 0 };
  const sessions = [await sessionRow("s2", transcriptWithCandidate())];

  const result = await runCascade(
    sessions,
    provider(
      [{ worth_deep_analysis: false, reason: "the dependency fits the task", likely_categories: [] }],
      calls,
    ),
    log,
    diffFetcher(fetches),
  );

  assert.equal(fetches.count, 0);
  assert.equal(result.stage, "flash");
  assert.equal(result.publish, false);
  // The exact count belongs to the stage 0 detectors: what matters here is that
  // candidates existed, so stage 1 got to run.
  assert.ok(result.candidates >= 1);
  assert.equal(result.tokensIn, 1200);
  assert.equal(result.costUsd, 0.0001);
  assert.equal(calls.count, 1);
});

test("an approving triage runs stage 2 and the gate decides on the signal", async () => {
  const calls = { count: 0 };
  const fetches = { count: 0 };
  const sessions = [await sessionRow("s3", transcriptWithCandidate())];

  const result = await runCascade(
    sessions,
    provider([APPROVING_TRIAGE, { signals: [signal()] }], calls),
    log,
    diffFetcher(fetches),
  );

  assert.equal(calls.count, 2);
  assert.equal(fetches.count, 1);
  assert.equal(result.stage, "pro");
  assert.equal(result.publish, true);
  assert.equal(result.signals.length, 1);
  assert.equal(result.signalsAll.length, 1);
  assert.equal(result.triage?.likely_categories[0], "external_dependency");
  // Both stages are billed to this analysis.
  assert.equal(result.tokensIn, 2400);
  assert.equal(result.costUsd, 0.0002);
});

test("a session too long for one request is read in parts, announced before any call", async () => {
  const saved = process.env.ISY_DEEP_MAX_CHARS;
  process.env.ISY_DEEP_MAX_CHARS = "1500";
  try {
    const calls = { count: 0 };
    const sessions = [await sessionRow("s3-parts", transcriptWithCandidate())];
    // Triage first, then every part of stage 2 finds the same note.
    const parts: LlmProvider = {
      async complete(): Promise<LlmResponse> {
        calls.count += 1;
        const json = calls.count === 1 ? APPROVING_TRIAGE : { signals: [signal()] };
        return { json, tokensIn: 1200, tokensOut: 40, costUsd: 0.0001 };
      },
    };
    const noted: { parts: number; calls: number }[] = [];

    const result = await runCascade(sessions, parts, log, diffFetcher({ count: 0 }), undefined, undefined, {
      onParts: async (count) => {
        noted.push({ parts: count, calls: calls.count });
      },
    });

    assert.ok(calls.count > 2, `stage 2 made ${calls.count - 1} request(s)`);
    assert.equal(result.stage, "pro");
    // Every part is paid for, and the note they share is kept once.
    assert.equal(result.tokensIn, 1200 * calls.count);
    assert.equal(result.signalsAll.length, 1);
    assert.deepEqual(noted, [{ parts: calls.count - 1, calls: 0 }]);

    // A payer with room for one analysis gets one request, cut to fit, and no wait to announce.
    calls.count = 0;
    noted.length = 0;
    const single = await runCascade(sessions, parts, log, diffFetcher({ count: 0 }), undefined, undefined, {
      maxPasses: 1,
      onParts: async (count) => {
        noted.push({ parts: count, calls: calls.count });
      },
    });
    assert.equal(calls.count, 2);
    assert.equal(single.stage, "pro");
    assert.deepEqual(noted, []);
  } finally {
    if (saved === undefined) delete process.env.ISY_DEEP_MAX_CHARS;
    else process.env.ISY_DEEP_MAX_CHARS = saved;
  }
});

test("stage 2 finding nothing keeps the pull request silent", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s3b", transcriptWithCandidate())];

  const result = await runCascade(
    sessions,
    provider([APPROVING_TRIAGE, { signals: [] }], calls),
    log,
    diffFetcher({ count: 0 }),
  );

  assert.equal(result.stage, "pro");
  assert.equal(result.publish, false);
  assert.deepEqual(result.signals, []);
});

test("a signal the gate holds back is still reported as no publication", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s3c", transcriptWithCandidate())];

  const result = await runCascade(
    sessions,
    provider([APPROVING_TRIAGE, { signals: [signal({ severity: "low", confidence: 0.6 })] }], calls),
    log,
    diffFetcher({ count: 0 }),
  );

  assert.equal(result.publish, false);
  assert.equal(result.signals.length, 1);
});

test("a garbled triage response is asked again once, and garbled twice fails the job for good", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s4", transcriptWithCandidate())];
  const garbled = { worth_deep_analysis: "maybe" };

  // The repeat answers: the run goes on as if the first answer had been right.
  const recovered = await runCascade(
    sessions,
    provider([garbled, APPROVING_TRIAGE, { signals: [signal()] }], calls),
    log,
    diffFetcher({ count: 0 }),
  );
  assert.equal(recovered.stage, "pro");
  assert.equal(calls.count, 3);

  calls.count = 0;
  await assert.rejects(
    runCascade(sessions, provider([garbled, garbled], calls), log, diffFetcher({ count: 0 })),
    (error: Error & { stage?: string }) => error.stage === "flash" && isPermanentLlmFailure(error),
  );
  assert.equal(calls.count, 2);
});

test("a garbled deep response is asked again alone, and garbled twice fails the job in stage 2", async () => {
  const saved = process.env.ISY_DEEP_MAX_CHARS;
  process.env.ISY_DEEP_MAX_CHARS = "1500";
  try {
    const sessions = [await sessionRow("s4b", transcriptWithCandidate())];
    // Triage, then every part at once, so call 2 is the first part and call
    // `parts + 2` is the first call after all of them: its repeat.
    const attempt = async (garbled: (call: number, parts: number) => boolean) => {
      const seen = { calls: 0, parts: 0 };
      const answering: LlmProvider = {
        async complete(): Promise<LlmResponse> {
          seen.calls += 1;
          const json =
            seen.calls === 1
              ? APPROVING_TRIAGE
              : { signals: [signal(garbled(seen.calls, seen.parts) ? { confidence: 3 } : {})] };
          return { json, tokensIn: 1200, tokensOut: 40, costUsd: 0.0001 };
        },
      };
      const outcome = await runCascade(
        sessions,
        answering,
        log,
        diffFetcher({ count: 0 }),
        undefined,
        undefined,
        {
          onParts: async (count) => {
            seen.parts = count;
          },
        },
      ).catch((error: unknown) => error);
      return { ...seen, outcome: outcome as { stage?: string; tokensIn?: number } };
    };

    // Only the garbled part is asked again; the parts that answered are kept.
    const once = await attempt((call) => call === 2);
    assert.ok(once.parts > 1, `split into ${once.parts} part(s)`);
    assert.equal(once.calls, once.parts + 2);
    assert.equal(once.outcome.stage, "pro");
    // The thrown-away answer is on no row (the `ponytail:` in `cascade.ts:askAgainIfMalformed`).
    assert.equal(once.outcome.tokensIn, 1200 * (once.parts + 1));

    const twice = await attempt((call, parts) => call === 2 || call === parts + 2);
    assert.equal(twice.calls, twice.parts + 2);
    assert.ok(twice.outcome instanceof Error);
    assert.equal(twice.outcome.stage, "pro");
    assert.equal(isPermanentLlmFailure(twice.outcome), true);
  } finally {
    if (saved === undefined) delete process.env.ISY_DEEP_MAX_CHARS;
    else process.env.ISY_DEEP_MAX_CHARS = saved;
  }
});

test("a diff the worker could not fetch fails the job in stage 2", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s4c", transcriptWithCandidate())];
  const failing = async (): Promise<never> => {
    throw new Error("503 from GitHub");
  };

  await assert.rejects(
    runCascade(sessions, provider([APPROVING_TRIAGE, { signals: [] }], calls), log, failing),
    (error: Error & { stage?: string }) => error.stage === "pro",
  );
  // The model was never asked to read a pull request nobody could describe.
  assert.equal(calls.count, 1);
});

test("a session whose raw transcript is gone is dropped, not fatal", async () => {
  const calls = { count: 0 };
  const missing = { id: "s5", rawPath: join(tmpdir(), "isy-does-not-exist.jsonl.gz") } as never;
  const sessions = [missing, await sessionRow("s6", shortTranscript())];

  const result = await runCascade(sessions, provider([], calls), log, diffFetcher({ count: 0 }));

  assert.deepEqual(result.sessionIds, ["s6"]);
});

test("carries stage 0 back out so a later push need not recompute it", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s7", shortTranscript())];

  const result = await runCascade(sessions, provider([], calls), log, diffFetcher({ count: 0 }));

  // The digest travels with the version it was computed from: an upload can
  // land while the cascade runs, and storing it against a newer row would
  // claim an identity the transcript never had.
  assert.equal(result.digests.length, 1);
  assert.equal(result.digests[0]!.id, "s7");
  assert.equal(result.digests[0]!.contentHash, "sha256:s7");
  assert.match(result.digests[0]!.candidateHash, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(result.digests[0]!.candidates, []);
});

/** Long enough for the volume gate, and the agent never touches a file. */
function readOnlyTranscript(): string {
  const lines = [
    record(0, "assistant", [
      { type: "tool_use", id: "tool-1", name: "Read", input: { file_path: "src/pay.ts" } },
    ]),
  ];
  for (let index = 1; index < 25; index += 1) {
    lines.push(record(index, "assistant", [{ type: "text", text: `step ${index}` }]));
  }
  return lines.join("\n");
}

test("a session that edited no file is left out of the analysis", async () => {
  const calls = { count: 0 };
  const sessions = [
    await sessionRow("s-read", readOnlyTranscript()),
    await sessionRow("s-edit", transcriptWithCandidate()),
  ];

  const result = await runCascade(
    sessions,
    provider([{ worth_deep_analysis: false, reason: "routine work", likely_categories: [] }], calls),
    log,
    diffFetcher({ count: 0 }),
  );

  assert.deepEqual(result.sessionIds, ["s-edit"]);
  // The verdict is still written back, so `matchSessions` can drop that session
  // on the next push without opening its transcript.
  assert.deepEqual(
    result.digests.map((digest) => [digest.id, digest.hasFileEdits]),
    [
      ["s-read", false],
      ["s-edit", true],
    ],
  );
});

test("a pull request whose every session edited nothing has nothing to analyse", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s-read-only", readOnlyTranscript())];

  const result = await runCascade(sessions, provider([], calls), log, diffFetcher({ count: 0 }));

  assert.deepEqual(result.sessionIds, []);
  assert.equal(result.stage, "heuristics");
  assert.equal(calls.count, 0);
  assert.equal(result.digests[0]!.hasFileEdits, false);
});

/** Enough separate findings that the heuristics carry the case on their own. */
function transcriptWithManyCandidates(): string {
  const lines = [
    record(0, "assistant", [
      {
        type: "tool_use",
        id: "tool-1",
        name: "Edit",
        input: { file_path: "src/pay.ts", old_string: "a", new_string: "b" },
      },
    ]),
  ];
  ["left-pad", "is-odd", "chalk"].forEach((pkg, index) => {
    lines.push(
      record(index + 1, "assistant", [
        {
          type: "tool_use",
          id: `tool-install-${index}`,
          name: "Bash",
          input: { command: `npm install ${pkg}` },
        },
      ]),
    );
  });
  for (let index = 4; index < 28; index += 1) {
    lines.push(record(index, "assistant", [{ type: "text", text: `step ${index}` }]));
  }
  return lines.join("\n");
}

test("heuristics strong enough on their own skip triage and go straight to stage 2", async () => {
  const calls = { count: 0 };
  const fetches = { count: 0 };
  const sessions = [await sessionRow("s5", transcriptWithManyCandidates())];

  // Only the deep response is queued: a triage call would empty the queue and throw.
  const result = await runCascade(
    sessions,
    provider([{ signals: [signal()] }], calls),
    log,
    diffFetcher(fetches),
  );

  assert.ok(result.candidates >= 3, "the fixture must clear the weight floor");
  assert.equal(result.stage, "pro");
  assert.equal(calls.count, 1, "stage 1 must not have been called");
  assert.equal(fetches.count, 1);
  // The synthesised triage names what stage 0 actually found, not a fixed list.
  const triage = result.triage;
  assert.ok(triage, "the bypass must still record a triage verdict");
  assert.ok(triage.likely_categories.includes("external_dependency"));
  assert.equal(triage.worth_deep_analysis, true);
});

test("one lone finding still pays for triage", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s6", transcriptWithCandidate())];

  const result = await runCascade(
    sessions,
    provider([{ worth_deep_analysis: false, reason: "routine", likely_categories: [] }], calls),
    log,
    diffFetcher({ count: 0 }),
  );

  // The floor is what separates the two: below it the model still gets a say.
  assert.ok(deepWeightFloor() > 0.7);
  assert.equal(result.stage, "flash");
  assert.equal(calls.count, 1);
});

/** Runs `body` with one env switch set, and puts the environment back after. */
async function withEnv(name: string, value: string, body: () => Promise<void>): Promise<void> {
  const before = process.env[name];
  process.env[name] = value;
  try {
    await body();
  } finally {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  }
}

test("ISY_SKIP_STAGE1 goes straight to stage 2 without paying for triage", async () => {
  await withEnv("ISY_SKIP_STAGE1", "1", async () => {
    const calls = { count: 0 };
    const sessions = [await sessionRow("s8", transcriptWithCandidate())];

    // One lone finding: below the weight floor, so triage would normally run.
    // Only the deep response is queued, and a triage call would empty the queue.
    const result = await runCascade(
      sessions,
      provider([{ signals: [signal()] }], calls),
      log,
      diffFetcher({ count: 0 }),
    );

    assert.equal(result.stage, "pro");
    assert.equal(calls.count, 1);
    assert.match(result.triage?.reason ?? "", /switched off/);
  });
});

test("ISY_SKIP_STAGE0 lets a session the detectors cleared reach the model", async () => {
  await withEnv("ISY_SKIP_STAGE0", "1", async () => {
    await withEnv("ISY_SKIP_STAGE1", "1", async () => {
      const calls = { count: 0 };
      const fetches = { count: 0 };
      // Too short for the volume gate: stage 0 finds nothing at all here.
      const sessions = [await sessionRow("s9", shortTranscript())];

      const result = await runCascade(
        sessions,
        provider([{ signals: [] }], calls),
        log,
        diffFetcher(fetches),
      );

      assert.equal(result.candidates, 0);
      assert.equal(result.stage, "pro");
      assert.equal(calls.count, 1);
      assert.equal(fetches.count, 1);
    });
  });
});

test("the switches are off by default, and stage 0 still ends the analysis", async () => {
  assert.equal(stageSkipped(0), false);
  assert.equal(stageSkipped(1), false);
});

test("a published signal carries the tool calls behind it", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s10", transcriptWithCandidate())];

  const result = await runCascade(
    sessions,
    provider([APPROVING_TRIAGE, { signals: [signal()] }], calls),
    log,
    diffFetcher({ count: 0 }),
  );

  // The trail is built here, while the transcripts are still parsed: the comment
  // is rendered much later, with nothing but the signal to go on.
  const evidence = result.signals[0]?.evidence;
  assert.ok(evidence);
  assert.equal(evidence.anchorIndex, 1);
  assert.deepEqual(evidence.steps, [
    { i: 0, tool: "Edit", detail: "src/pay.ts", at: "2026-08-17T12:00:00.000Z" },
    { i: 1, tool: "Bash", detail: "npm install left-pad", at: "2026-08-17T12:01:00.000Z" },
  ]);
  assert.equal(evidence.omitted, 0);
});

test("a signal the model could not anchor still reaches the gate", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s11", transcriptWithCandidate())];

  const result = await runCascade(
    sessions,
    provider(
      [APPROVING_TRIAGE, { signals: [signal({ category: "known_gap", anchor: null })] }],
      calls,
    ),
    log,
    diffFetcher({ count: 0 }),
  );

  assert.equal(result.signalsAll.length, 1);
  assert.equal(result.signalsAll[0]?.evidence, undefined);
});

test("a note whose only proof is the agent talking about itself is dropped", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s12", transcriptWithCandidate())];

  const result = await runCascade(
    sessions,
    provider(
      [
        APPROVING_TRIAGE,
        // Record 5 is an assistant message with no tool call: the agent saying
        // it got something wrong, which is not evidence of anything.
        {
          signals: [
            signal({
              category: "unverified_fix",
              anchor: { sessionId: "session-1", i: 5, kind: "message" },
            }),
          ],
        },
      ],
      calls,
    ),
    log,
    diffFetcher({ count: 0 }),
  );

  assert.equal(result.publish, false);
  assert.deepEqual(result.signalsAll, []);
});

test("an assumption may rest on a message, because it lives nowhere else", async () => {
  const calls = { count: 0 };
  const sessions = [await sessionRow("s13", transcriptWithCandidate())];

  const result = await runCascade(
    sessions,
    provider(
      [
        APPROVING_TRIAGE,
        {
          signals: [
            signal({
              category: "unverified_assumption",
              anchor: { sessionId: "session-1", i: 5, kind: "message" },
            }),
          ],
        },
      ],
      calls,
    ),
    log,
    diffFetcher({ count: 0 }),
  );

  assert.equal(result.signalsAll.length, 1);
});

test("the call sites the agent never opened reach stage 2", async () => {
  const sessions = [await sessionRow("s10", transcriptWithCandidate())];
  const requests: LlmRequest[] = [];

  const result = await runCascade(
    sessions,
    {
      async complete(request) {
        requests.push(request);
        const json = requests.length === 1 ? APPROVING_TRIAGE : { signals: [signal()] };
        return { json, tokensIn: 10, tokensOut: 5, costUsd: 0 };
      },
    },
    log,
    diffFetcher({ count: 0 }),
    undefined,
    async () => [
      { symbol: "chargeCustomer", path: "src/never-opened.ts", fragment: "chargeCustomer(total)" },
    ],
  );

  assert.equal(result.stage, "pro");
  const sent = JSON.parse(requests.at(-1)?.user ?? "{}");
  assert.deepEqual(sent.context, [
    { symbol: "chargeCustomer", path: "src/never-opened.ts", fragment: "chargeCustomer(total)" },
  ]);
});

test("a failed call site lookup costs the analysis nothing", async () => {
  const sessions = [await sessionRow("s11", transcriptWithCandidate())];
  const calls = { count: 0 };

  // The search API is rate limited well below the rest of GitHub, so this is the
  // ordinary case rather than the exceptional one.
  const result = await runCascade(
    sessions,
    provider([APPROVING_TRIAGE, { signals: [signal()] }], calls),
    log,
    diffFetcher({ count: 0 }),
    undefined,
    async () => {
      throw new Error("API rate limit exceeded for installation");
    },
  );

  assert.equal(result.stage, "pro");
  assert.equal(result.signals.length, 1);
});
