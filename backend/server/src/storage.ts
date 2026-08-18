import { mkdir, readFile, writeFile } from "node:fs/promises";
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
