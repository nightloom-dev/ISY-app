import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createGunzip, gunzip } from "node:zlib";
import { setImmediate as nextTurn } from "node:timers/promises";
import { promisify } from "node:util";
import { maskTranscript } from "./mask.js";

const gunzipAsync = promisify(gunzip);

/**
 * An upload is checked only for the gzip magic, and a few megabytes of it can
 * inflate to more memory than the host has. Past this a transcript would not
 * fit in one string anyway: V8 stops a little over 512 MB.
 */
export const MAX_TRANSCRIPT_BYTES = 256 * 1024 * 1024;

/**
 * A long session is tens of thousands of records. This is far past that and far
 * under what `split("\n")` survives: past about 134 million pieces V8 aborts the
 * process, no try/catch stops that, and a quarter of a megabyte of gzip inflates
 * to 256 million newlines.
 */
export const MAX_TRANSCRIPT_LINES = 1_000_000;

/** Nearly always a tool's output past this, though a long enough `Write` gets here too. */
const MAX_LINE_BYTES = 1024 * 1024;

function dataDir(): string {
  return resolve(process.env.ISY_DATA_DIR ?? "data");
}

/**
 * ponytail: raw transcripts live on the local disk (a PaaS volume).
 * S3-compatible storage is the eventual plan — swap the two functions below
 * once a bucket exists, `rawPath` is already the only thing the database knows
 * about.
 */
export async function storeTranscript(
  userId: string,
  claudeSessionId: string,
  digest: string,
  raw: Buffer,
): Promise<string> {
  const dir = join(dataDir(), "sessions", userId);
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${claudeSessionId}-${digest}.jsonl.gz`);
  await writeFile(path, raw);
  return path;
}

/**
 * The stored gzip JSONL as text, ready for the parser, with every absolute path
 * masked.
 *
 * The masking sits here rather than at each caller because this is the only
 * door out of storage: the cascade and the report page both come through it,
 * and a new consumer cannot forget. The measurement scripts read fixtures off
 * the working tree instead, so they call `maskTranscript` themselves — an eval
 * on an unmasked transcript measures an input production never sends.
 *
 * What was uploaded stays on disk as it arrived — a transcript is evidence, and
 * rewriting it would make the content hash a lie — so this is the boundary
 * where the developer's machine stops being visible.
 */
async function inflated(rawPath: string): Promise<string> {
  const plain = await gunzipAsync(await readFile(rawPath), { maxOutputLength: MAX_TRANSCRIPT_BYTES });
  let lines = 0;
  for (let at = plain.indexOf(0x0a); at !== -1; at = plain.indexOf(0x0a, at + 1)) {
    lines += 1;
    if (lines > MAX_TRANSCRIPT_LINES) throw new Error(`transcript has over ${MAX_TRANSCRIPT_LINES} lines`);
  }
  return plain.toString("utf8");
}

export async function readTranscript(rawPath: string): Promise<string> {
  const text = await inflated(rawPath);
  // Inflating holds the transcript twice off the heap until the event loop has turned.
  // Masking and the parse behind it run in one go, beside those copies otherwise.
  await nextTurn();
  return maskTranscript(text);
}

/**
 * An uploaded transcript's lines, one at a time, for a request that wants few of
 * them. Inflated and split whole, it would hold up every other request and the
 * worker, which share this process. Here each chunk comes back through the event
 * loop, and what stays in memory is one line.
 *
 * Throws where `readTranscript` would refuse the file. A line over a megabyte comes
 * back empty, as no other line does, so the caller knows one went unread.
 */
export async function* transcriptLines(compressed: Buffer): AsyncGenerator<Buffer> {
  const inflating = createGunzip();
  inflating.end(compressed);

  let bytes = 0;
  let lines = 0;
  let partial: Buffer[] = [];
  let partialBytes = 0;

  for await (const chunk of inflating as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > MAX_TRANSCRIPT_BYTES) throw new Error(`transcript is over ${MAX_TRANSCRIPT_BYTES} bytes`);

    let start = 0;
    for (let end = chunk.indexOf(0x0a); end !== -1; end = chunk.indexOf(0x0a, start)) {
      lines += 1;
      if (lines > MAX_TRANSCRIPT_LINES) throw new Error(`transcript has over ${MAX_TRANSCRIPT_LINES} lines`);

      const length = partialBytes + end - start;
      if (length > MAX_LINE_BYTES) yield Buffer.alloc(0);
      else if (length > 0) yield Buffer.concat([...partial, chunk.subarray(start, end)]);
      partial = [];
      partialBytes = 0;
      start = end + 1;
    }

    partialBytes += chunk.length - start;
    if (partialBytes <= MAX_LINE_BYTES) partial.push(chunk.subarray(start));
  }

  if (partialBytes > MAX_LINE_BYTES) yield Buffer.alloc(0);
  else if (partialBytes > 0) yield Buffer.concat(partial);
}

/**
 * Drops a transcript no row points at any more. A session that grows across
 * several commits would otherwise leave one file per version on the volume, and
 * every version is a prefix of the one that replaced it.
 */
export async function deleteTranscript(rawPath: string): Promise<void> {
  try {
    await rm(rawPath, { force: true });
  } catch {
    // Storage that will not give a file up is not worth failing an upload over.
  }
}

/**
 * One LLM call written next to the transcripts, on the same volume. Nothing
 * reads these back: they exist so that a person on the server can open the
 * exact prompt and answer behind an analysis of a pull request.
 *
 * `repoFullName` comes off a webhook payload, so the two path segments are
 * built from a whitelist rather than from whatever GitHub sent.
 *
 * ponytail: nothing prunes them, and a stage 2 prompt carries whole
 * transcripts — a busy repository costs megabytes per pull request. Add a
 * script next to prune-transcripts.ts once the volume starts to hurt.
 */
export async function storeLlmCall(
  repoFullName: string,
  prNumber: number,
  name: string,
  record: unknown,
): Promise<string> {
  const repo = repoFullName.replace(/[^A-Za-z0-9._-]+/g, "_");
  const dir = join(dataDir(), "llm", repo, `pr-${Math.trunc(prNumber)}`);
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${name.replace(/[^A-Za-z0-9._-]+/g, "_")}.json`);
  await writeFile(path, `${JSON.stringify(record, null, 2)}\n`);
  return path;
}
