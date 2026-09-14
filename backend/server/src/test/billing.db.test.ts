import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PLANS, cycleWindow } from "../account.js";
import {
  accountFor,
  checkQuota,
  creditBalance,
  grantCredits,
  poolUsage,
  spendCredit,
} from "../billing.js";
import { prisma } from "../db.js";

const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

const REPO = "billing-db-test/repo";
const NOW = new Date("2026-09-12T12:00:00.000Z");

let userId: string;

/**
 * The sessions uploaded for a repository, as a run on it records them: a
 * repository is in an account's scope only through a session one of its
 * analyses was built from (`auth.ts:reposOf`).
 */
async function sessionsOn(repo: string): Promise<string[]> {
  const rows = await prisma.session.findMany({ where: { repoFullName: repo }, select: { id: true } });
  return rows.map((row) => row.id);
}

/** A run that called the model, which is what `tokensIn` records (`billing.ts`). */
async function paidRun(prNumber: number, tokensIn = 1000): Promise<void> {
  await prisma.analysis.create({
    data: {
      repoFullName: REPO,
      prNumber,
      prHeadSha: "sha",
      sessionIds: await sessionsOn(REPO),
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
    create: { githubId: -6, githubLogin: "billing-db-test", plan: "free" },
    update: { plan: "free" },
  });
  userId = user.id;

  await prisma.analysis.deleteMany({ where: { repoFullName: REPO } });
  await prisma.session.deleteMany({ where: { userId } });
  // `userRepos` is the scope the counter is measured over, and a session the
  // runs were built from (`paidRun`) is the only thing that puts a repository in it.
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
    create: { githubId: -7, githubLogin: "billing-db-test-paid", plan: "pro" },
    update: { plan: "pro" },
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

/**
 * Credits and seats: the two ways past the cycle cap. Each builds its own
 * account and repository — the counters above are a different fixture and
 * borrowing them would make either test depend on the order of both.
 */
const PAID_REPO = "billing-db-test/paid";
const PARTS_REPO = "billing-db-test/parts";
const TEAM_REPO_A = "billing-db-test/team-a";
const TEAM_REPO_B = "billing-db-test/team-b";

async function accountWith(
  githubId: number,
  login: string,
  plan: string,
  repo: string,
): Promise<string> {
  const user = await prisma.user.upsert({
    where: { githubId },
    create: { githubId, githubLogin: login, plan },
    update: { plan },
  });
  await prisma.session.deleteMany({ where: { userId: user.id } });
  await prisma.session.create({
    data: {
      userId: user.id,
      claudeSessionId: `${login}-session`,
      contentHash: "hash",
      repoFullName: repo,
      branch: "main",
      headSha: "sha",
      recentShas: [],
      startedAt: NOW,
      endedAt: NOW,
      rawPath: "none",
      sizeBytes: 1,
    },
  });
  return user.id;
}

/** Fills a pool to the brim: `count` runs that each called the model. */
async function fillPool(repo: string, count: number, from = 1000): Promise<void> {
  const sessionIds = await sessionsOn(repo);
  await prisma.analysis.createMany({
    data: Array.from({ length: count }, (_, index) => ({
      repoFullName: repo,
      prNumber: from + index,
      prHeadSha: "sha",
      sessionIds,
      stage: "deep",
      outcome: "silent",
      signals: [],
      tokensIn: 1000,
      tokensOut: 100,
      createdAt: NOW,
    })),
  });
}

test("a credit pays for the run the cycle cannot", { skip: !database }, async () => {
  const soloId = await accountWith(-8, "billing-db-test-solo", "solo", PAID_REPO);
  try {
    await fillPool(PAID_REPO, PLANS.solo.analyses);

    const spent = await checkQuota([soloId], PAID_REPO, 1, NOW);
    assert.equal(spent.allowed, false);
    assert.equal(spent.block, "cycle");

    await grantCredits(soloId, 2, "test");
    const onCredit = await checkQuota([soloId], PAID_REPO, 1, NOW);
    assert.equal(onCredit.allowed, true);
    assert.equal(onCredit.creditPayerId, soloId);

    // Spending is what the queue does once the model has actually been called.
    await spendCredit(soloId, "analysis-id");
    assert.equal(await creditBalance([soloId]), 1);
  } finally {
    await prisma.analysis.deleteMany({ where: { repoFullName: PAID_REPO } });
    await prisma.creditEntry.deleteMany({ where: { userId: soloId } });
    await prisma.session.deleteMany({ where: { userId: soloId } });
    await prisma.user.delete({ where: { id: soloId } });
  }
});

test("a long run counts as several analyses, and credits cover what the plan cannot", { skip: !database }, async () => {
  const soloId = await accountWith(-11, "billing-db-test-parts", "solo", PARTS_REPO);
  try {
    await fillPool(PARTS_REPO, PLANS.solo.analyses - 3);
    await prisma.analysis.create({
      data: {
        repoFullName: PARTS_REPO,
        prNumber: 1,
        prHeadSha: "sha",
        sessionIds: await sessionsOn(PARTS_REPO),
        stage: "pro",
        outcome: "silent",
        signals: [],
        tokensIn: 1000,
        charged: 2,
        createdAt: NOW,
      },
    });

    const account = await accountFor(soloId);
    assert.equal(await poolUsage(account, cycleWindow(NOW).start), PLANS.solo.analyses - 1);

    // One analysis left and no credits: the run may count as one, no more.
    const tight = await checkQuota([soloId], PARTS_REPO, 2, NOW);
    assert.equal(tight.allowed, true);
    assert.equal(tight.planLeft, 1);
    assert.equal(tight.budget, 1);
    assert.equal(tight.creditPayerId, undefined);

    // Credits stand behind the plan before it runs out.
    await grantCredits(soloId, 3, "test");
    const backed = await checkQuota([soloId], PARTS_REPO, 2, NOW);
    assert.equal(backed.planLeft, 1);
    assert.equal(backed.budget, 4);
    assert.equal(backed.creditPayerId, soloId);

    await spendCredit(soloId, "analysis-id", 3);
    assert.equal(await creditBalance([soloId]), 0);
  } finally {
    await prisma.analysis.deleteMany({ where: { repoFullName: PARTS_REPO } });
    await prisma.creditEntry.deleteMany({ where: { userId: soloId } });
    await prisma.session.deleteMany({ where: { userId: soloId } });
    await prisma.user.delete({ where: { id: soloId } });
  }
});

test("a free plan holds credits but cannot spend them", { skip: !database }, async () => {
  await grantCredits(userId, 5, "test");
  try {
    // The cycle is spent by the tests above; `PLANS.free.credits` is false, so
    // the balance changes nothing.
    const verdict = await checkQuota([userId], REPO, 999, NOW);
    assert.equal(verdict.allowed, false);
    assert.equal(verdict.block, "cycle");
    assert.equal(verdict.creditPayerId, undefined);
  } finally {
    await prisma.creditEntry.deleteMany({ where: { userId } });
  }
});

test("a workspace pools its seats and its repositories", { skip: !database }, async () => {
  const oneId = await accountWith(-9, "billing-db-test-team-1", "free", TEAM_REPO_A);
  const twoId = await accountWith(-10, "billing-db-test-team-2", "free", TEAM_REPO_B);
  const workspace = await prisma.workspace.create({
    data: {
      name: "billing-db-test-workspace",
      members: { create: [{ userId: oneId, role: "owner" }, { userId: twoId }] },
    },
  });
  try {
    // The seat is the plan: both accounts are `free` in their own column.
    const account = await accountFor(oneId);
    assert.equal(account.kind, "workspace");
    assert.equal(account.tier, "team");
    assert.equal(account.seats, 2);
    assert.equal(account.analyses, PLANS.team.analyses * 2);

    // One member's runs draw on the pool the other is counted against.
    await fillPool(TEAM_REPO_B, PLANS.team.analyses + 1, 2000);
    assert.equal(await poolUsage(account, cycleWindow(NOW).start), PLANS.team.analyses + 1);
    assert.equal((await checkQuota([oneId], TEAM_REPO_A, 1, NOW)).allowed, true);

    await fillPool(TEAM_REPO_A, PLANS.team.analyses, 3000);
    const full = await checkQuota([oneId], TEAM_REPO_A, 1, NOW);
    assert.equal(full.allowed, false);
    assert.equal(full.block, "cycle");
    assert.equal(full.tier, "team");
  } finally {
    await prisma.analysis.deleteMany({ where: { repoFullName: { in: [TEAM_REPO_A, TEAM_REPO_B] } } });
    await prisma.workspace.delete({ where: { id: workspace.id } });
    await prisma.session.deleteMany({ where: { userId: { in: [oneId, twoId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [oneId, twoId] } } });
  }
});
