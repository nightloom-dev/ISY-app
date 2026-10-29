import assert from "node:assert/strict";
import { test } from "node:test";
import { prisma } from "../db.js";
import { enqueueAnalyzePr } from "../queue.js";
import type { AnalyzePrPayload } from "../webhooks.js";

const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

const REPO = "acme/queue-db-test";

const payload = (prHeadSha: string): AnalyzePrPayload => ({
  repoFullName: REPO,
  prNumber: 7,
  prHeadSha,
  installationId: 1,
  branch: "feat/x",
  prTitle: "x",
  prCreatedAt: "2026-10-01T00:00:00Z",
});

test("a push merged into a job waiting out its backoff starts afresh", { skip: !database }, async (t) => {
  const clean = async () => {
    await prisma.job.deleteMany({ where: { payload: { path: ["repoFullName"], equals: REPO } } });
    await prisma.prState.deleteMany({ where: { repoFullName: REPO } });
  };
  t.after(clean);
  await clean();

  const id = await enqueueAnalyzePr(payload("a".repeat(40)));
  const later = new Date(Date.now() + 25 * 60_000);
  await prisma.job.update({ where: { id }, data: { attempts: 2, runAfter: later, lastError: "502" } });

  // The same head is a retry still owed: it keeps its place and its count.
  assert.equal(await enqueueAnalyzePr(payload("a".repeat(40))), id);
  let job = await prisma.job.findUniqueOrThrow({ where: { id } });
  assert.equal(job.attempts, 2);
  assert.equal(job.runAfter.getTime(), later.getTime());

  assert.equal(await enqueueAnalyzePr(payload("b".repeat(40))), id);
  job = await prisma.job.findUniqueOrThrow({ where: { id } });
  assert.equal(job.attempts, 0);
  assert.equal(job.lastError, null);
  assert.ok(job.runAfter.getTime() <= Date.now());
  assert.equal((job.payload as unknown as AnalyzePrPayload).prHeadSha, "b".repeat(40));
});
