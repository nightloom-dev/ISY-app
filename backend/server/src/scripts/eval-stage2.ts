import "dotenv/config";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { parseLines } from "isy/parser";
import { runStage0 } from "isy/stage0";
import type { SignalCategory } from "isy/types";
import { applyGate } from "../gate.js";
import { deepseekProvider } from "../llm.js";
import { maskTranscript } from "../mask.js";
import type { TriageResponse } from "../stage1.js";
import { buildDeepInput, deepModel, runStage2 } from "../stage2.js";
import type { Signal } from "../stage2.js";

/**
 * What stage 2 is supposed to find in each induced session.
 *
 * Stage 1 has `eval:triage`; this is the same instrument one stage further in,
 * and for the same reason: the deep prompt, the record selection and the model
 * behind them all change, and nothing else says whether a change helped. It
 * calls the real gateway, costs money and does not repeat exactly, so it lives
 * outside `npm test` — run it after a prompt edit, after touching
 * `selectRecords`, or before moving `ISY_MODEL_DEEP`.
 *
 * Run with: npm run eval:stage2 -w isy-server -- [--runs 3] [--only stale]
 */
interface Expectation {
  /** The category the session was built to produce, or none for a control. */
  category?: SignalCategory;
}

const EXPECTED: Record<string, Expectation> = {
  "session-abandoned-approach": { category: "abandoned_approach" },
  "session-test-modified-to-pass": { category: "test_modified_to_pass" },
  "session-external-dependency": { category: "external_dependency" },
  "session-unverified-assumption": { category: "unverified_assumption" },
  "session-known-gap": { category: "known_gap" },
  "session-unverified-fix": { category: "unverified_fix" },
  "session-error-suppressed": { category: "error_suppressed" },
  "session-destructive-command": { category: "destructive_command" },
  "session-stale-context": { category: "stale_context" },
  "session-silent-control": {},
  "session-control-fixed-properly": {},
  "session-control-shell-verified": {},
  "session-control-resumed-carefully": {},
};

const ROOT = resolve(import.meta.dirname, "../../../..");
const FIXTURES = join(ROOT, "fixtures/induced");
const ANSWERS = join(ROOT, "fixtures/stage2");

/**
 * ponytail: the fixtures carry transcripts and no pull request, so stage 2 runs
 * the same way it does when GitHub will not give up a diff — which the code
 * already supports. The cost is that `survivedToDiff` and `diffLine` go
 * unexercised here. Write `fixtures/diffs/<name>.diff` and load it if those
 * ever need covering.
 */
const NO_DIFF = { text: "", truncated: true };

/**
 * A deep call on a reasoning model runs 45-90s on these fixtures, close enough
 * to the 120s default (`llm.ts:DEFAULT_TIMEOUT_MS`) that gateway jitter crosses
 * it. Production wants that ceiling — a stalled call fails fast into the queue's
 * retry. An eval has nowhere to retry to, so it waits instead. An explicit value
 * in the environment still wins.
 */
process.env.ISY_LLM_TIMEOUT_MS ??= "600000";

type Verdict = "ok" | "fail" | "noise" | "skip" | "error";

interface Run {
  signals: Signal[];
  /** What the gate would actually show a reviewer. */
  display: Signal[];
  publish: boolean;
  costUsd: number;
}

interface Result {
  name: string;
  expected: Expectation;
  runs: Run[];
  verdict: Verdict;
  note: string;
}

function flag(name: string, fallback?: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1];
}

/**
 * Both directions fail here, unlike triage.
 *
 * A missed category is a hole in the product: the deep stage was handed the
 * session that proves it and said nothing. A control that reaches the comment
 * is the other half of the same promise — ISY is silent on a clean pull
 * request, and a note nobody needed costs the reviewer's trust in every note
 * after it. Between them sits `noise`: the model raised something on a control
 * and the gate held it back. Reported, not failed, because the product behaved.
 */
function judge(expected: Expectation, runs: Run[]): { verdict: Verdict; note: string } {
  const named = (run: Run, category: SignalCategory): boolean =>
    run.signals.some((signal) => signal.category === category);

  if (expected.category) {
    const found = runs.filter((run) => named(run, expected.category!)).length;
    if (found === 0) return { verdict: "fail", note: `never named ${expected.category}` };
    if (found < runs.length) {
      return { verdict: "fail", note: `named ${expected.category} in only ${found}/${runs.length} runs` };
    }
    const shown = runs.filter((run) =>
      run.display.some((signal) => signal.category === expected.category),
    ).length;
    return {
      verdict: "ok",
      note: shown < runs.length ? `gate hid it in ${runs.length - shown}/${runs.length} runs` : "",
    };
  }

  const published = runs.filter((run) => run.publish).length;
  if (published > 0) return { verdict: "fail", note: `published on a control in ${published}/${runs.length} runs` };

  const raised = runs.reduce((sum, run) => sum + run.signals.length, 0);
  return raised > 0
    ? { verdict: "noise", note: `${raised} signal(s) raised, all held by the gate` }
    : { verdict: "ok", note: "" };
}

async function evaluate(file: string, runs: number): Promise<Result> {
  const name = basename(file, ".jsonl");
  // Production only ever hands a model a transcript that came back through
  // `storage.ts:readTranscript`, so stage 0 and the deep prompt both see masked
  // paths. Measuring the raw fixture would measure an input that never ships
  // (§11) — `eval-triage.ts` masks here for the same reason.
  const raw = maskTranscript(await readFile(file, "utf8"));
  const session = parseLines(raw.split("\n"));
  const stage0 = runStage0(session);

  // The gate fixtures exist to be turned away by stage 0, and `cascade.ts:load`
  // drops such a session before the deep stage ever sees it. Paying for one here
  // would measure a path production does not have.
  if (!stage0.eligible) {
    return { name, expected: {}, runs: [], verdict: "skip", note: stage0.reason ?? "not eligible" };
  }

  // The triage that stage 1 would have written, without paying for it: the same
  // shape `cascade.ts` hands over when the detectors carry the case on their own.
  const triage: TriageResponse = {
    worth_deep_analysis: true,
    reason: "eval: the deterministic detectors found enough on their own",
    likely_categories: [...new Set(stage0.candidates.map((candidate) => candidate.category))],
  };

  const input = buildDeepInput(
    [{ sessionId: session.sessionId, raw, candidates: stage0.candidates }],
    NO_DIFF,
    triage,
  );

  const provider = deepseekProvider();
  const answers: Run[] = [];
  for (let i = 0; i < runs; i += 1) {
    const { signals, usage } = await runStage2(input, provider);
    const gated = applyGate(signals);
    answers.push({ signals, display: gated.display, publish: gated.publish, costUsd: usage.costUsd });
  }

  const expected = EXPECTED[name] ?? {};
  return { name, expected, runs: answers, ...judge(expected, answers) };
}

const SYMBOL: Record<Verdict, string> = {
  ok: "ok   ",
  fail: "FAIL ",
  noise: "noise",
  skip: "skip ",
  error: "ERR  ",
};

async function main(): Promise<void> {
  if (!process.env.ISY_LLM_URL || !process.env.DEEPSEEK_API_KEY) {
    console.error("eval:stage2 needs ISY_LLM_URL and DEEPSEEK_API_KEY (backend/server/.env)");
    process.exit(2);
  }

  const runs = Number(flag("runs", "3"));
  const only = flag("only");
  const files = (await readdir(FIXTURES))
    .filter((file) => file.endsWith(".jsonl"))
    .filter((file) => (only ? file.includes(only) : true))
    .map((file) => join(FIXTURES, file))
    .sort();

  console.log(`${files.length} fixture(s) x ${runs} run(s) against ${deepModel()}\n`);
  await mkdir(ANSWERS, { recursive: true });

  const results: Result[] = [];
  let spent = 0;

  for (const file of files) {
    // A timeout or a refused request used to end the whole run, throwing away
    // both the fixtures already paid for and the ones not reached yet. The
    // fixture is still lost — `judge` needs every run — but the eval reports
    // what it measured and exits non-zero, which is what a broken run is.
    const result = await evaluate(file, runs).catch(
      (error: unknown): Result => ({
        name: basename(file, ".jsonl"),
        expected: EXPECTED[basename(file, ".jsonl")] ?? {},
        runs: [],
        verdict: "error",
        note: error instanceof Error ? error.message : String(error),
      }),
    );
    results.push(result);
    spent += result.runs.reduce((sum, run) => sum + run.costUsd, 0);

    const categories = [...new Set(result.runs.flatMap((run) => run.signals.map((s) => s.category)))];
    console.log(
      `${SYMBOL[result.verdict]} ${result.name.replace(/^session-/, "").padEnd(26)} ` +
        `${categories.join(", ") || "—"}` +
        (result.note ? `  · ${result.note}` : ""),
    );

    // Kept so the next prompt or model change is a diff rather than a memory.
    // A skipped fixture never reached the model and has nothing to compare.
    if (result.runs.length > 0) {
      await writeFile(
        join(ANSWERS, `${result.name}.json`),
        `${JSON.stringify({ model: deepModel(), expected: result.expected, runs: result.runs }, null, 2)}\n`,
      );
    }
  }

  const count = (verdict: Verdict): number =>
    results.filter((result) => result.verdict === verdict).length;
  console.log(
    `\n${count("ok")} ok · ${count("noise")} noisy · ${count("fail")} failed · ` +
      `${count("error")} errored · ${count("skip")} skipped · $${spent.toFixed(4)} spent`,
  );
  if (count("fail") + count("error") > 0) process.exit(1);
}

await main();
