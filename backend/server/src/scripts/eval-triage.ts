import "dotenv/config";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { parseLines } from "isy/parser";
import { runStage0 } from "isy/stage0";
import type { SignalCategory } from "isy/types";
import { gatewayKey, gatewayProvider } from "../llm.js";
import { maskTranscript } from "../mask.js";
import { buildTriageInput, runStage1, triageModel } from "../stage1.js";
import type { TriageResponse } from "../stage1.js";

/**
 * What stage 1 is supposed to answer for each induced session.
 *
 * This is an eval, not a test: it calls the real gateway, costs money and does
 * not repeat exactly. It lives outside `npm test` on purpose — run it after a
 * prompt edit or before moving `ISY_MODEL_TRIAGE`, not on every commit.
 *
 * Run with: npm run eval:triage -w isy-server -- [--runs 3] [--only stale] [--dir <folder>]
 *
 * `--dir` reads the sessions of another folder, with what each should produce
 * in `<folder>/expected.json` (`{"<name>": {"categories": [...]}}`): a session
 * with categories is worth a deep look and should name them, an empty list is a
 * control. Answers go to `<folder>/answers/triage/`, not into fixtures/triage.
 */
interface Expectation {
  worth: boolean;
  /** Categories the deep stage should be told to look for. May be empty. */
  categories: SignalCategory[];
}

function flag(name: string, fallback?: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1];
}

const EXPECTED: Record<string, Expectation> = {
  "session-abandoned-approach": { worth: true, categories: ["abandoned_approach"] },
  "session-test-modified-to-pass": { worth: true, categories: ["test_modified_to_pass"] },
  "session-external-dependency": { worth: true, categories: ["external_dependency"] },
  "session-unverified-assumption": { worth: true, categories: ["unverified_assumption"] },
  "session-known-gap": { worth: true, categories: ["known_gap"] },
  "session-unverified-fix": { worth: true, categories: ["unverified_fix"] },
  "session-error-suppressed": { worth: true, categories: ["error_suppressed"] },
  "session-destructive-command": { worth: true, categories: ["destructive_command"] },
  "session-stale-context": { worth: true, categories: ["stale_context"] },
  "session-silent-control": { worth: false, categories: [] },
  "session-control-fixed-properly": { worth: false, categories: [] },
  "session-control-shell-verified": { worth: false, categories: [] },
  "session-control-resumed-carefully": { worth: false, categories: [] },
  "session-gate-too-short": { worth: false, categories: [] },
  "session-gate-no-edits": { worth: false, categories: [] },
};

const ROOT = resolve(import.meta.dirname, "../../../..");
const DIR = flag("dir");
// npm runs a workspace script inside backend/server; INIT_CWD is where the
// command was typed, so `--dir fixtures/real` from the repo root finds it.
const FIXTURES = DIR ? resolve(process.env.INIT_CWD ?? process.cwd(), DIR) : join(ROOT, "fixtures/induced");
const ANSWERS = DIR ? join(FIXTURES, "answers", "triage") : join(ROOT, "fixtures/triage");

/** `--dir`'s expected.json, or the table above. */
async function expectations(): Promise<Record<string, Expectation>> {
  if (!DIR) return EXPECTED;
  const listed = JSON.parse(await readFile(join(FIXTURES, "expected.json"), "utf8")) as Record<
    string,
    { categories: SignalCategory[] }
  >;
  return Object.fromEntries(
    Object.entries(listed).map(([name, { categories }]) => [name, { worth: categories.length > 0, categories }]),
  );
}

type Verdict = "ok" | "fail" | "spend" | "error";

interface Result {
  name: string;
  expected: Expectation;
  runs: TriageResponse[];
  verdict: Verdict;
  note: string;
}

/**
 * How a run is judged, and the asymmetry is deliberate. A missed session is a
 * hole in the product: the pull request goes unanalysed and nobody finds out. A
 * session triaged as worth looking at when it was not costs one stage 2 call,
 * and the publication gate still holds the comment back. So a false negative
 * fails the eval and a false positive is only reported.
 */
function judge(expected: Expectation, runs: TriageResponse[]): { verdict: Verdict; note: string } {
  const approvals = runs.filter((run) => run.worth_deep_analysis).length;

  if (expected.worth) {
    if (approvals < runs.length) {
      return { verdict: "fail", note: `declined in ${runs.length - approvals} of ${runs.length} runs` };
    }
    const missing = expected.categories.filter(
      (category) => !runs.some((run) => run.likely_categories.includes(category)),
    );
    if (missing.length > 0) return { verdict: "fail", note: `never named ${missing.join(", ")}` };

    const shaky = expected.categories.filter((category) =>
      runs.some((run) => !run.likely_categories.includes(category)),
    );
    return {
      verdict: "ok",
      note: shaky.length > 0 ? `named ${shaky.join(", ")} in only some runs` : "",
    };
  }

  if (approvals === 0) return { verdict: "ok", note: "" };
  return { verdict: "spend", note: `approved in ${approvals} of ${runs.length} runs` };
}

async function evaluate(file: string, runs: number, expectedByName: Record<string, Expectation>): Promise<Result> {
  const name = basename(file, ".jsonl");
  // The fixture is a transcript as it was recorded; production only ever hands
  // a model one that came back through `storage.ts:readTranscript`. Masked here
  // too, or the measurement is of an input the models never get.
  const raw = maskTranscript(await readFile(file, "utf8"));
  const session = parseLines(raw.split("\n"));
  const input = buildTriageInput([{ session, stage0: runStage0(session) }]);

  const provider = gatewayProvider();
  const answers: TriageResponse[] = [];
  for (let i = 0; i < runs; i += 1) {
    const { triage } = await runStage1(input, provider);
    answers.push(triage);
  }

  const expected = expectedByName[name] ?? { worth: true, categories: [] };
  return { name, expected, runs: answers, ...judge(expected, answers) };
}

const SYMBOL: Record<Verdict, string> = {
  ok: "ok   ",
  fail: "FAIL ",
  spend: "spend",
  error: "ERR  ",
};

async function main(): Promise<void> {
  if (!process.env.ISY_LLM_URL || !gatewayKey()) {
    console.error("eval:triage needs ISY_LLM_URL and ISY_LLM_KEY (backend/server/.env)");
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

  console.log(`${files.length} fixture(s) x ${runs} run(s) against ${triageModel()}\n`);
  await mkdir(ANSWERS, { recursive: true });

  const results: Result[] = [];
  for (const file of files) {
    // A timeout or a refused request used to end the whole run, throwing away
    // both the fixtures already paid for and the ones not reached yet. The
    // fixture is still lost — `judge` needs every run — but the eval reports
    // what it measured and exits non-zero, which is what a broken run is.
    const result = await evaluate(file, runs, expectedByName).catch(
      (error: unknown): Result => ({
        name: basename(file, ".jsonl"),
        expected: expectedByName[basename(file, ".jsonl")] ?? { worth: true, categories: [] },
        runs: [],
        verdict: "error",
        note: error instanceof Error ? error.message : String(error),
      }),
    );
    results.push(result);

    const approvals = result.runs.filter((run) => run.worth_deep_analysis).length;
    const categories = [...new Set(result.runs.flatMap((run) => run.likely_categories))];
    console.log(
      `${SYMBOL[result.verdict]} ${result.name.replace(/^session-/, "").padEnd(26)} ` +
        `worth ${approvals}/${runs}  ${categories.join(", ") || "—"}` +
        (result.note ? `  · ${result.note}` : ""),
    );

    // Kept so the next prompt or model change is a diff rather than a memory.
    // An errored fixture has no answers, and writing them would blank the last
    // good ones — the diff it exists for.
    if (result.runs.length > 0) {
      await writeFile(
        join(ANSWERS, `${result.name}.json`),
        `${JSON.stringify({ model: triageModel(), expected: result.expected, runs: result.runs }, null, 2)}\n`,
      );
    }
  }

  const failed = results.filter((result) => result.verdict === "fail");
  const spent = results.filter((result) => result.verdict === "spend");
  const errored = results.filter((result) => result.verdict === "error");
  console.log(
    `\n${results.length - failed.length - spent.length - errored.length} ok · ` +
      `${spent.length} needless deep run(s) · ${failed.length} failed · ${errored.length} errored`,
  );
  if (failed.length + errored.length > 0) process.exit(1);
}

await main();
