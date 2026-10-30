import assert from "node:assert/strict";
import { test } from "node:test";
import type { Octokit } from "@octokit/rest";
import { prisma } from "../db.js";
import { enqueueAnalyzePr, reclaimStale } from "../queue.js";
import { renderNoSignals, renderStarted } from "../report.js";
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

test("a run its worker died on with no attempts left does not stay in progress", { skip: !database }, async (t) => {
  const clean = async () => {
    await prisma.job.deleteMany({ where: { payload: { path: ["repoFullName"], equals: REPO } } });
    await prisma.prComment.deleteMany({ where: { repoFullName: REPO } });
    await prisma.analysis.deleteMany({ where: { repoFullName: REPO } });
  };
  t.after(clean);
  await clean();

  // PR 7 died mid-run, under its in-progress body. PR 8 died before posting
  // one: its comment still holds the findings of a revision that was analysed.
  // PR 9's run was overtaken: a newer one settled clean after it went quiet.
  const lockedAt = new Date(Date.now() - 20 * 60_000);
  for (const prNumber of [7, 8, 9]) {
    await prisma.job.create({
      data: { kind: "analyze_pr", payload: { ...payload("c".repeat(40)), prNumber }, status: "running", attempts: 4, lockedAt },
    });
  }
  await prisma.prComment.create({ data: { repoFullName: REPO, prNumber: 7, commentId: 70n, emptied: true } });
  await prisma.prComment.create({ data: { repoFullName: REPO, prNumber: 8, commentId: 80n, emptied: false } });
  await prisma.prComment.create({ data: { repoFullName: REPO, prNumber: 9, commentId: 90n, emptied: true } });
  const bodies: Record<number, string> = {
    70: renderStarted(1),
    90: renderNoSignals({ sessionCount: 1, analysisId: "a1", hadSignals: false }),
  };

  const edits: { comment_id: number; body: string }[] = [];
  const octokit = {
    rest: {
      issues: {
        getComment: async ({ comment_id }: { comment_id: number }) => ({ data: { body: bodies[comment_id] } }),
        updateComment: async (edit: { comment_id: number; body: string }) => void edits.push(edit),
      },
    },
  } as unknown as Octokit;
  const log = { info() {}, warn() {}, error() {} } as never;
  await reclaimStale(log, async () => octokit);

  const jobs = await prisma.job.findMany({ where: { payload: { path: ["repoFullName"], equals: REPO } } });
  assert.deepEqual(
    jobs.map((job) => job.status),
    ["failed", "failed", "failed"],
  );
  const rows = await prisma.analysis.findMany({ where: { repoFullName: REPO }, orderBy: { prNumber: "asc" } });
  assert.deepEqual(
    rows.map((row) => [row.prNumber, row.outcome]),
    [
      [7, "error"],
      [8, "error"],
      [9, "error"],
    ],
  );
  assert.deepEqual(
    edits.map((edit) => edit.comment_id),
    [70],
  );
  assert.match(edits[0].body, /could not finish/);
});
