import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { parseLines } from "isy/parser";
import type { ContentBlock, ParsedSession } from "isy/types";
import { distinctBlocks } from "../report-view.js";

/**
 * What a transcript holds twice, and where the copies sit.
 *
 * The report view drops a repeated moment before it reaches the feed
 * (`distinctBlocks`), which fixes the page but says nothing about why the
 * transcript had it. That answer is upstream — in the CLI that wrote the file
 * or the adapter that converted it — and it is different for each shape:
 *
 *   copies adjacent          the agent writes each turn twice (streamed, then
 *                            appended to its context)
 *   copies far apart, and    a branch was grafted back into the file: a rewind
 *   the clock steps back     (`agents/kimi-records.ts`), or a resumed session
 *                            handed a copy of its own history
 *   copies exact, whole file the file was concatenated with itself
 *
 * Run with:
 *   npm run inspect-transcript -- <path to .jsonl or .jsonl.gz>
 *   npm run inspect-transcript -- --analysis <analysisId>   (needs DATABASE_URL)
 */

const SAMPLES = 5;

function identity(block: ContentBlock): string | undefined {
  if (block.type === "tool_use") {
    return typeof block.raw.id === "string" ? `call ${block.raw.id}` : undefined;
  }
  if (block.type !== "text" && block.type !== "thinking") return undefined;
  if (!block.timestamp || !block.text) return undefined;
  return `${block.type} at ${block.timestamp}: ${block.text.slice(0, 60).replace(/\s+/g, " ")}`;
}

async function transcriptsOf(argument: string): Promise<{ name: string; text: string }[]> {
  if (argument !== "--analysis") {
    const raw = await readFile(argument);
    const text = argument.endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
    return [{ name: argument, text }];
  }

  const analysisId = process.argv[3];
  if (!analysisId) throw new Error("--analysis needs an analysis id");

  // Imported here, not at the top: the file mode is worth having on a machine
  // with no database and no generated Prisma client.
  const { prisma } = await import("../db.js");
  const { readTranscript } = await import("../storage.js");

  const analysis = await prisma.analysis.findUnique({ where: { id: analysisId } });
  if (!analysis) throw new Error(`no analysis ${analysisId}`);

  const rows = await prisma.session.findMany({
    where: { id: { in: analysis.sessionIds } },
    select: { id: true, claudeSessionId: true, rawPath: true },
  });

  return Promise.all(
    rows.map(async (row) => ({
      name: `${row.claudeSessionId} (${row.rawPath})`,
      text: await readTranscript(row.rawPath),
    })),
  );
}

function report(name: string, session: ParsedSession): void {
  const kept = new Set(distinctBlocks(session).map((entry) => entry.index));
  const firstSeen = new Map<string, number>();
  const copies: { identity: string; from: number; to: number }[] = [];

  for (const [index, block] of session.blocks.entries()) {
    const key = identity(block);
    if (key === undefined) continue;
    const first = firstSeen.get(key);
    if (first === undefined) firstSeen.set(key, index);
    else if (!kept.has(index)) copies.push({ identity: key, from: first, to: index });
  }

  // Records the clock walks backwards on: where a branch was grafted in, or a
  // copy of the session's own history begins.
  let previous = "";
  const rewinds: number[] = [];
  for (const [index, record] of session.records.entries()) {
    const timestamp = typeof record.timestamp === "string" ? record.timestamp : "";
    if (!timestamp) continue;
    if (previous && timestamp < previous) rewinds.push(index);
    previous = timestamp;
  }

  console.log(`\n${name}`);
  console.log(`  records ${session.records.length}, blocks ${session.blocks.length}`);
  console.log(`  repeated moments: ${copies.length}`);
  console.log(`  the clock steps back at ${rewinds.length} record(s)`);

  const distances = copies.map((copy) => copy.to - copy.from);
  if (distances.length > 0) {
    const adjacent = distances.filter((distance) => distance <= 4).length;
    console.log(
      `  copies ${adjacent} of ${distances.length} sit next to their original` +
        ` (records apart: min ${Math.min(...distances)}, max ${Math.max(...distances)})`,
    );
  }

  for (const copy of copies.slice(0, SAMPLES)) {
    console.log(`    block ${copy.to} repeats block ${copy.from} — ${copy.identity}`);
  }
  if (copies.length > SAMPLES) console.log(`    ... and ${copies.length - SAMPLES} more`);
}

async function main(): Promise<void> {
  const argument = process.argv[2];
  if (!argument) {
    console.error("usage: inspect-transcript <path> | --analysis <analysisId>");
    process.exitCode = 1;
    return;
  }

  for (const { name, text } of await transcriptsOf(argument)) {
    report(name, parseLines(text.split("\n")));
  }
}

await main();
