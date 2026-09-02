import "dotenv/config";
import { readFile, readdir, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { parseLines } from "isy/parser";
import { runStage0 } from "isy/stage0";
import { maskTranscript } from "../mask.js";
import { trimForModel } from "../stage2.js";

/**
 * What stage 2 would actually send, measured before anything is optimised.
 *
 * `ISY_DEEP_MAX_CHARS` is a ceiling, not a size: a budget of two million
 * characters says nothing about whether a real session is twenty thousand or
 * five hundred thousand. Trimming the transcript to make room for surrounding
 * code is only worth building if the transcript is where the tokens are, and
 * this answers that from real files instead of from the limit.
 *
 * Costs nothing: no gateway, no GitHub, no database.
 *
 * Run with: npm run measure:stage2 -- [path ...]
 */

/** Characters per token, close enough for deciding whether a problem exists. */
const CHARS_PER_TOKEN = 4;

interface Breakdown {
  /** Bytes of the JSON block, by what the block is. */
  [kind: string]: number;
}

interface Measured {
  name: string;
  rawChars: number;
  trimmedChars: number;
  records: number;
  breakdown: Breakdown;
  /** Would the pipeline analyse this session at all, or does stage 0 drop it? */
  eligible: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Where the characters went, by block. `tool_result` is split off from the tool
 * that produced it: a file the agent read is the case the swap would reclaim,
 * and a test run's output is not.
 */
function attribute(transcript: string): { breakdown: Breakdown; records: number } {
  const breakdown: Breakdown = {};
  const add = (kind: string, chars: number): void => {
    breakdown[kind] = (breakdown[kind] ?? 0) + chars;
  };

  const tools = new Map<string, string>();
  const lines = transcript.split("\n").filter((line) => line.trim().length > 0);

  // Two passes: a result names the call that made it, not the tool behind it.
  for (const pass of [0, 1]) {
    for (const line of lines) {
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isObject(record)) continue;
      const message = isObject(record.message) ? record.message : undefined;
      const content = message?.content;

      if (pass === 0) {
        if (!Array.isArray(content)) continue;
        for (const block of content) {
          if (isObject(block) && block.type === "tool_use" && typeof block.id === "string") {
            tools.set(block.id, typeof block.name === "string" ? block.name : "?");
          }
        }
        continue;
      }

      if (typeof content === "string") {
        add(`${record.type}:text`, content.length);
        continue;
      }
      if (!Array.isArray(content)) {
        add("other", line.length);
        continue;
      }

      for (const block of content) {
        if (!isObject(block)) continue;
        const chars = JSON.stringify(block).length;
        if (block.type === "tool_result") {
          const tool =
            typeof block.tool_use_id === "string" ? tools.get(block.tool_use_id) : undefined;
          add(`tool_result:${tool ?? "?"}`, chars);
        } else if (block.type === "tool_use") {
          add(`tool_use:${typeof block.name === "string" ? block.name : "?"}`, chars);
        } else {
          add(String(block.type ?? "unknown"), chars);
        }
      }
    }
  }

  return { breakdown, records: lines.length };
}

async function measure(file: string): Promise<Measured> {
  // The fixture is a transcript as it was recorded; production only ever hands
  // a model one that came back through `storage.ts:readTranscript`. Masked here
  // too, or the measurement is of an input the models never get (§11).
  const raw = maskTranscript(await readFile(file, "utf8"));
  const trimmed = trimForModel(raw);
  const { breakdown, records } = attribute(trimmed.transcript);
  return {
    name: basename(file, ".jsonl"),
    rawChars: raw.length,
    trimmedChars: trimmed.transcript.length,
    records,
    breakdown,
    eligible: runStage0(parseLines(raw.split("\n"))).eligible,
  };
}

/** Every `.jsonl` under a path, one level of directories deep either way. */
async function transcripts(path: string): Promise<string[]> {
  if ((await stat(path)).isFile()) return [path];

  const found: string[] = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isFile() && entry.name.endsWith(".jsonl")) found.push(full);
    else if (entry.isDirectory()) found.push(...(await transcripts(full)));
  }
  return found.sort();
}

function tokens(chars: number): string {
  return `${Math.round(chars / CHARS_PER_TOKEN).toLocaleString("en-US")}t`;
}

function percent(part: number, whole: number): string {
  return whole === 0 ? "0%" : `${Math.round((part / whole) * 100)}%`;
}

async function main(): Promise<void> {
  const paths = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
  const roots = paths.length > 0 ? paths : [resolve(import.meta.dirname, "../../../../fixtures/induced")];

  const files: string[] = [];
  for (const root of roots) files.push(...(await transcripts(root)));
  if (files.length === 0) {
    console.error("no .jsonl transcripts under", roots.join(", "));
    process.exit(2);
  }

  const all: Measured[] = [];
  for (const file of files) all.push(await measure(file));

  // A corpus of transcripts is not a corpus of pull requests. A chat in the home
  // directory, an aborted run, a session that edited nothing — stage 0 drops all
  // of them before a model is ever called, and counting them drags the median
  // down to a number no analysis will ever cost. `--all` puts them back.
  const dropped = all.filter((row) => !row.eligible).length;
  const measured = process.argv.includes("--all") ? all : all.filter((row) => row.eligible);
  if (measured.length === 0) {
    console.error(`all ${all.length} session(s) were dropped by stage 0; nothing to measure`);
    process.exit(2);
  }
  measured.sort((a, b) => b.trimmedChars - a.trimmedChars);

  console.log(`${"session".padEnd(34)} ${"raw".padStart(9)} ${"sent".padStart(9)} ${"cut".padStart(5)}`);
  for (const row of measured.slice(0, 20)) {
    console.log(
      `${row.name.slice(0, 34).padEnd(34)} ${tokens(row.rawChars).padStart(9)} ` +
        `${tokens(row.trimmedChars).padStart(9)} ${percent(row.rawChars - row.trimmedChars, row.rawChars).padStart(5)}`,
    );
  }
  if (measured.length > 20) console.log(`... and ${measured.length - 20} more`);

  const total = measured.reduce((sum, row) => sum + row.trimmedChars, 0);
  const sorted = measured.map((row) => row.trimmedChars).sort((a, b) => a - b);
  const at = (fraction: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;

  console.log(
    `\n${measured.length} session(s) stage 0 would analyse` +
      (dropped > 0 ? ` (${dropped} dropped as too short or edit-free)` : "") +
      ", what stage 2 would be handed:",
  );
  console.log(`  median ${tokens(at(0.5))}   p90 ${tokens(at(0.9))}   max ${tokens(sorted.at(-1) ?? 0)}`);

  const combined: Breakdown = {};
  for (const row of measured) {
    for (const [kind, chars] of Object.entries(row.breakdown)) {
      combined[kind] = (combined[kind] ?? 0) + chars;
    }
  }

  // Whatever the blocks do not account for is the per-record JSON envelope:
  // `i`, `at`, `type`, and the `message` wrapper, paid once per record.
  const inBlocks = Object.values(combined).reduce((sum, chars) => sum + chars, 0);
  combined["(record envelope)"] = Math.max(0, total - inBlocks);

  console.log("\nwhere the characters are:");
  for (const [kind, chars] of Object.entries(combined).sort((a, b) => b[1] - a[1]).slice(0, 15)) {
    console.log(`  ${kind.padEnd(30)} ${tokens(chars).padStart(10)}  ${percent(chars, total).padStart(4)}`);
  }
}

await main();
