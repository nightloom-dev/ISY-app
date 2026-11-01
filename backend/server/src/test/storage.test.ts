import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { gzipSync } from "node:zlib";
import { MAX_TRANSCRIPT_LINES, readTranscript, transcriptLines } from "../storage.js";

async function linesOf(plain: string | Buffer): Promise<string[]> {
  const lines: string[] = [];
  for await (const line of transcriptLines(gzipSync(plain))) lines.push(line.toString("utf8"));
  return lines;
}

const newlines = (count: number): Buffer => Buffer.alloc(count, 0x0a);

test("a transcript's lines come back whole, wherever the chunks fall", async () => {
  const long = "x".repeat(1024 * 1024);
  assert.deepEqual(await linesOf(`one\n\n\n${long}\ntwo still two\r\n${long}`), [
    "one",
    long,
    "two still two\r",
    long,
  ]);
  assert.deepEqual(await linesOf(""), []);
  assert.deepEqual(await linesOf("\n"), []);
});

test("a line over a megabyte comes back empty, and the next one read", async () => {
  const long = "x".repeat(1024 * 1024 + 1);
  assert.deepEqual(await linesOf(`before\n${long}\nafter\n${long}`), ["before", "", "after", ""]);
});

test("reading a transcript line by line stops where reading it whole would refuse", async () => {
  assert.deepEqual(await linesOf(newlines(MAX_TRANSCRIPT_LINES)), []);
  await assert.rejects(linesOf(newlines(MAX_TRANSCRIPT_LINES + 1)), /lines/);
  await assert.rejects(linesOf(Buffer.alloc(300 * 1024 * 1024, 0x78)), /bytes/);
  await assert.rejects(async () => {
    for await (const _ of transcriptLines(gzipSync("one\ntwo\n").subarray(0, 12)));
  });
});

test("a transcript is masked without both copies inflating it leaves off the heap", async () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  const size = 32 * 1024 * 1024;
  const dir = await mkdtemp(join(tmpdir(), "isy-storage-"));
  const parse = JSON.parse;
  try {
    const path = join(dir, "t.jsonl.gz");
    await writeFile(path, gzipSync(`{"type":"user","x":"${"x".repeat(size)}"}`));
    collect();
    const baseline = process.memoryUsage().arrayBuffers;
    let peak = 0;
    JSON.parse = (text: string) => {
      collect();
      peak = Math.max(peak, process.memoryUsage().arrayBuffers - baseline);
      return parse(text);
    };
    await readTranscript(path);
    assert.ok(peak < size * 1.5, `${Math.round(peak / 1024 / 1024)} MB of buffers were still held`);
  } finally {
    JSON.parse = parse;
    await rm(dir, { recursive: true, force: true });
  }
});

test("a stored transcript of nothing but newlines is refused rather than split", async () => {
  const dir = await mkdtemp(join(tmpdir(), "isy-storage-"));
  try {
    const stored = async (plain: Buffer): Promise<string> => {
      const path = join(dir, "t.jsonl.gz");
      await writeFile(path, gzipSync(plain));
      return path;
    };
    await readTranscript(await stored(newlines(MAX_TRANSCRIPT_LINES)));
    await assert.rejects(readTranscript(await stored(newlines(MAX_TRANSCRIPT_LINES + 1))), /lines/);
    // Split, this many pieces abort the process: V8 has no error to throw.
    await assert.rejects(readTranscript(await stored(newlines(140_000_000))), /lines/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
