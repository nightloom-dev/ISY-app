import "dotenv/config";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { parseLines } from "isy/parser";
import { runStage0 } from "isy/stage0";
import type { SignalCategory } from "isy/types";
import { applyGate } from "../gate.js";
import { deepMaxDiffChars, truncateDiff } from "../github.js";
import { gatewayKey, gatewayProvider } from "../llm.js";
import { maskTranscript } from "../mask.js";
import { prepareDiff } from "../noise.js";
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
 * Run with: npm run eval:stage2 -w isy-server -- [--runs 3] [--only stale] [--dir <folder>]
 *
 * `--dir` reads the sessions of another folder instead, with what each should
 * produce in `<folder>/expected.json` (`{"<name>": {"categories": [...]}}`, an
 * empty list for a control) and the answers written to `<folder>/answers/`, so
 * sessions recorded elsewhere never overwrite the ones kept here.
 */
interface Expectation {
  /** The category the session was built to produce, or none for a control. */
  category?: SignalCategory;
  /** Every category the session should produce, when there is more than one. */
  categories?: SignalCategory[];
}

function flag(name: string, fallback?: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1];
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
const DIR = flag("dir");
// npm runs a workspace script inside backend/server; INIT_CWD is where the
// command was typed, so `--dir fixtures/real` from the repo root finds it.
const FIXTURES = DIR ? resolve(process.env.INIT_CWD ?? process.cwd(), DIR) : join(ROOT, "fixtures/induced");
const ANSWERS = DIR ? join(FIXTURES, "answers") : join(ROOT, "fixtures/stage2");

/**
 * The induced fixtures carry transcripts and no pull request, so stage 2 runs
 * the way it does when GitHub will not give up a diff — which the code already
 * supports. A session with a `<name>.diff` beside it gets that diff instead,
 * prepared the way `github.ts:prDiff` prepares a pull request's: lockfiles and
 * assets cut, then the budget.
 */
const NO_DIFF = { text: "", truncated: true };

async function diffFor(file: string): Promise<{ text: string; truncated: boolean }> {
  const path = file.replace(/\.jsonl$/, ".diff");
  if (!existsSync(path)) return NO_DIFF;
  return truncateDiff(prepareDiff(await readFile(path, "utf8")), deepMaxDiffChars());
}

/** `--dir`'s expected.json, or the table above. */
async function expectations(): Promise<Record<string, Expectation>> {
  if (!DIR) return EXPECTED;
  const listed = JSON.parse(await readFile(join(FIXTURES, "expected.json"), "utf8")) as Record<
    string,
    { categories: SignalCategory[] }
  >;
  return Object.fromEntries(Object.entries(listed).map(([name, { categories }]) => [name, { categories }]));
}

function wanted(expected: Expectation): SignalCategory[] {
  return expected.categories ?? (expected.category ? [expected.category] : []);
}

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

  const categories = wanted(expected);
  if (categories.length > 0) {
    // One judgement per category; the session fails if any of them does. A single
    // category reads exactly as it always has.
    const notes: string[] = [];
    let failed = false;
    for (const category of categories) {
      const found = runs.filter((run) => named(run, category)).length;
      if (found === 0) {
        failed = true;
        notes.push(`never named ${category}`);
        continue;
      }
      if (found < runs.length) {
        failed = true;
        notes.push(`named ${category} in only ${found}/${runs.length} runs`);
        continue;
      }
      const shown = runs.filter((run) => run.display.some((signal) => signal.category === category)).length;
      if (shown < runs.length) {
        notes.push(`${categories.length > 1 ? `${category}: ` : ""}gate hid it in ${runs.length - shown}/${runs.length} runs`);
      }
    }
    return { verdict: failed ? "fail" : "ok", note: notes.join("; ") };
  }

  const published = runs.filter((run) => run.publish).length;
  if (published > 0) return { verdict: "fail", note: `published on a control in ${published}/${runs.length} runs` };

  const raised = runs.reduce((sum, run) => sum + run.signals.length, 0);
  return raised > 0
    ? { verdict: "noise", note: `${raised} signal(s) raised, all held by the gate` }
    : { verdict: "ok", note: "" };
}

async function evaluate(file: string, runs: number, expectedByName: Record<string, Expectation>): Promise<Result> {
  const name = basename(file, ".jsonl");
  // Production only ever hands a model a transcript that came back through
  // `storage.ts:readTranscript`, so stage 0 and the deep prompt both see masked
  // paths. Measuring the raw fixture would measure an input that never ships
  // — `eval-triage.ts` masks here for the same reason.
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
    await diffFor(file),
    triage,
  );

  const provider = gatewayProvider();
  const answers: Run[] = [];
  for (let i = 0; i < runs; i += 1) {
    const { signals, usage } = await runStage2(input, provider);
    const gated = applyGate(signals);
    answers.push({ signals, display: gated.display, publish: gated.publish, costUsd: usage.costUsd });
  }

  const expected = expectedByName[name] ?? {};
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
  if (!process.env.ISY_LLM_URL || !gatewayKey()) {
    console.error("eval:stage2 needs ISY_LLM_URL and ISY_LLM_KEY (backend/server/.env)");
    process.exit(2);
  }

  const runs = Number(flag("runs", "3"));
  const only = flag("only");
  const expectedByName = await expectations();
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
    const result = await evaluate(file, runs, expectedByName).catch(
      (error: unknown): Result => ({
        name: basename(file, ".jsonl"),
        expected: expectedByName[basename(file, ".jsonl")] ?? {},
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
