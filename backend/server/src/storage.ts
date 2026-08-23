import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";

const gunzipAsync = promisify(gunzip);

function dataDir(): string {
  return resolve(process.env.ISY_DATA_DIR ?? "data");
}

/**
 * ponytail: raw transcripts live on the local disk (a PaaS volume). §5.3 wants
 * S3-compatible storage — swap the two functions below once a bucket exists,
 * `rawPath` is already the only thing the database knows about.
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

/** The stored gzip JSONL as text, ready for the parser (§7.2). */
export async function readTranscript(rawPath: string): Promise<string> {
  const compressed = await readFile(rawPath);
  const plain = await gunzipAsync(compressed);
  return plain.toString("utf8");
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
 * exact prompt and answer behind an analysis of a pull request (§7.3, §7.4).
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
