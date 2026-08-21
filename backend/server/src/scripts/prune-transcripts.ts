import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { prisma } from "../db.js";
import { deleteTranscript } from "../storage.js";

/**
 * Deletes transcripts no session row points at.
 *
 * Two things leave them behind. Collapsing the old one-row-per-version key kept
 * the newest row of each session and dropped the rest, but a SQL migration
 * cannot reach the volume. And any upload that superseded a version before the
 * route learned to clean up after itself left its predecessor there.
 *
 * Safe to run repeatedly, and safe to run while the server is up: a file is
 * only removed when no row references it, and rows are written before the
 * transcript they name is read.
 *
 * Run with: npm run prune-transcripts -- [--dry-run]
 */
async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const root = join(resolve(process.env.ISY_DATA_DIR ?? "data"), "sessions");

  const referenced = new Set(
    (await prisma.session.findMany({ select: { rawPath: true } })).map((row) =>
      resolve(row.rawPath),
    ),
  );

  let scanned = 0;
  let removed = 0;
  let bytes = 0;

  let users: string[];
  try {
    users = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    console.log(`no transcript directory at ${root}`);
    return;
  }

  for (const user of users) {
    const dir = join(root, user);
    for (const name of await readdir(dir)) {
      if (!name.endsWith(".jsonl.gz")) continue;

      const path = join(dir, name);
      scanned += 1;
      if (referenced.has(path)) continue;

      bytes += (await stat(path)).size;
      removed += 1;
      if (!dryRun) await deleteTranscript(path);
    }
  }

  const megabytes = (bytes / (1024 * 1024)).toFixed(1);
  console.log(
    dryRun
      ? `${removed} of ${scanned} transcripts are unreferenced (${megabytes} MB), nothing deleted`
      : `deleted ${removed} of ${scanned} transcripts (${megabytes} MB)`,
  );
}

await main();
await prisma.$disconnect();
