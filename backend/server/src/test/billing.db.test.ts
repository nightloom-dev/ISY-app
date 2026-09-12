import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PLANS } from "../account.js";
import { checkQuota } from "../billing.js";
import { prisma } from "../db.js";

const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

const REPO = "billing-db-test/repo";
const NOW = new Date("2026-09-12T12:00:00.000Z");

let userId: string;

/** A run that called the model, which is what `tokensIn` records (`billing.ts`). */
async function paidRun(prNumber: number, tokensIn = 1000): Promise<void> {
  await prisma.analysis.create({
    data: {
      repoFullName: REPO,
      prNumber,
      prHeadSha: "sha",
      sessionIds: [],
      stage: "deep",
      outcome: "silent",
      signals: [],
      tokensIn,
      tokensOut: 100,
      createdAt: NOW,
    },
  });
}

before(async () => {
  if (!database) return;
  const user = await prisma.user.upsert({
    where: { githubId: -6 },
    create: { githubId: -6, githubLogin: "billing-db-test", admittedAt: NOW, plan: "free" },
    update: { admittedAt: NOW, plan: "free" },
  });
  userId = user.id;

  await prisma.analysis.deleteMany({ where: { repoFullName: REPO } });
  await prisma.session.deleteMany({ where: { userId } });
  // `userRepos` is the scope the counter is measured over, and a session is the
  // only thing that puts a repository in it.
  await prisma.session.create({
    data: {
      userId,
      claudeSessionId: "billing-db-test-session",
      contentHash: "hash",
      repoFullName: REPO,
      branch: "main",
      headSha: "sha",
      recentShas: [],
      startedAt: NOW,
      endedAt: NOW,
      rawPath: "none",
      sizeBytes: 1,
    },
  });
});

after(async () => {
  if (!database) return;
  await prisma.analysis.deleteMany({ where: { repoFullName: REPO } });
  await prisma.session.deleteMany({ where: { userId } });
});

test("a fresh cycle may spend", { skip: !database }, async () => {
  const verdict = await checkQuota([userId], REPO, 1, NOW);
  assert.equal(verdict.allowed, true);
  assert.equal(verdict.tier, "free");
});

test("runs that never called the model cost no quota", { skip: !database }, async () => {
  // `reused` and a pull request stage 0 found nothing in: both leave a row.
  for (let pr = 100; pr < 110; pr += 1) await paidRun(pr, 0);
  assert.equal((await checkQuota([userId], REPO, 1, NOW)).allowed, true);
});

test("one pull request cannot spend the whole cycle", { skip: !database }, async () => {
  for (let run = 0; run < PLANS.free.runsPerPr; run += 1) await paidRun(1);

  const blocked = await checkQuota([userId], REPO, 1, NOW);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.block, "pull_request");

  // Another pull request is a different counter, and the cycle still has room.
  assert.equal((await checkQuota([userId], REPO, 2, NOW)).allowed, true);
});

test("the cycle runs out and says which limit stopped it", { skip: !database }, async () => {
  for (let pr = 2; pr <= PLANS.free.analyses; pr += 1) await paidRun(pr);

  const blocked = await checkQuota([userId], REPO, 999, NOW);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.block, "cycle");

  // Next month is a new cycle: the same rows are outside it.
  const next = new Date("2026-10-01T00:00:00.000Z");
  assert.equal((await checkQuota([userId], REPO, 999, next)).allowed, true);
});

test("a co-author with room pays for a pull request the other cannot", { skip: !database }, async () => {
  const paid = await prisma.user.upsert({
    where: { githubId: -7 },
    create: { githubId: -7, githubLogin: "billing-db-test-paid", admittedAt: NOW, plan: "pro" },
    update: { admittedAt: NOW, plan: "pro" },
  });
  try {
    // The exhausted account alone is refused; together with a plan that has
    // room, the run goes ahead and is named on the wider plan.
    assert.equal((await checkQuota([userId], REPO, 999, NOW)).allowed, false);
    const verdict = await checkQuota([userId, paid.id], REPO, 999, NOW);
    assert.equal(verdict.allowed, true);
    assert.equal(verdict.tier, "pro");
  } finally {
    await prisma.user.delete({ where: { id: paid.id } });
  }
});
