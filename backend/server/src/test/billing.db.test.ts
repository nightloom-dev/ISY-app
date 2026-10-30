import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { PLANS, cycleWindow } from "../account.js";
import { userTier } from "../auth.js";
import {
  accountFor,
  applyPurchase,
  checkQuota,
  creditBalance,
  extendPlan,
  grantCredits,
  planRefusal,
  poolUsage,
  spendCredit,
} from "../billing.js";
import { prisma } from "../db.js";

const DAY_MS = 24 * 60 * 60 * 1000;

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

async function buyer(githubId: number, login: string): Promise<string> {
  const user = await prisma.user.upsert({
    where: { githubId },
    create: { githubId, githubLogin: login, plan: "free" },
    update: { plan: "free", renewsAt: null },
  });
  await prisma.workspace.deleteMany({ where: { members: { some: { userId: user.id } } } });
  await prisma.payment.deleteMany({ where: { userId: user.id } });
  await prisma.creditEntry.deleteMany({ where: { userId: user.id } });
  return user.id;
}

test("a paid notice applies once, however many times and however together it arrives", { skip: !database }, async () => {
  // Real time, not `NOW`: whether a term is still running is read against the clock.
  const now = new Date();
  const userId = await buyer(-12, "billing-db-test-buyer");
  try {
    const pro = { item: "pro", term: "month", seats: 1, credits: 0 } as const;
    const deliveries = await Promise.all([
      applyPurchase(userId, pro, "heleket-db-test-pro", now),
      applyPurchase(userId, pro, "heleket-db-test-pro", now),
    ]);
    assert.equal(deliveries.filter((delivery) => !delivery.duplicate).length, 1);
    assert.equal(deliveries[0]!.paymentId, deliveries[1]!.paymentId);
    await applyPurchase(userId, pro, "heleket-db-test-pro", now);

    const bought = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { plan: true, renewsAt: true } });
    assert.equal(bought.plan, "pro");
    assert.equal(bought.renewsAt?.getTime(), now.getTime() + 30 * DAY_MS);

    // A second month paid before the first ends is added to it.
    await applyPurchase(userId, pro, "heleket-db-test-pro-2", now);
    const renewed = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { renewsAt: true } });
    assert.equal(renewed.renewsAt?.getTime(), now.getTime() + 60 * DAY_MS);

    const pack = { item: "credits", term: "month", seats: 1, credits: 25 } as const;
    await applyPurchase(userId, pack, "heleket-db-test-credits", now);
    await applyPurchase(userId, pack, "heleket-db-test-credits", now);
    assert.equal(await creditBalance([userId]), 25);

    const payments = await prisma.payment.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
    assert.deepEqual(
      payments.map((payment) => [payment.kind, payment.amountUsd.toString(), payment.note]),
      [
        ["subscription", "24", "pro, 30 days"],
        ["subscription", "24", "pro, 30 days"],
        ["credits", "12.5", "25 credits"],
      ],
    );
  } finally {
    await prisma.user.delete({ where: { id: userId } });
  }
});

test("two different invoices paid at the same moment both extend the term", { skip: !database }, async () => {
  const now = new Date();
  const userId = await buyer(-117, "billing-db-test-together");
  try {
    const pro = { item: "pro", term: "month", seats: 1, credits: 0 } as const;
    await Promise.all([
      applyPurchase(userId, pro, "heleket-db-test-together-1", now),
      applyPurchase(userId, pro, "heleket-db-test-together-2", now),
    ]);
    const bought = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { renewsAt: true } });
    assert.equal(bought.renewsAt?.getTime(), now.getTime() + 60 * DAY_MS);
  } finally {
    await prisma.user.delete({ where: { id: userId } });
  }
});

test("a plan code redeemed while a payment is applied keeps the paid days", { skip: !database }, async () => {
  const now = new Date();
  const userId = await buyer(-118, "billing-db-test-code-and-payment");
  try {
    // A payment mid-transaction: its lock is held and the term already moved.
    let locked!: () => void;
    const held = new Promise<void>((resolve) => (locked = resolve));
    const payment = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      await extendPlan(userId, "pro", 30, now, tx);
      locked();
      await sleep(300);
    });
    await held;
    // What a redeemed 30-day Pro code does (`codes.ts:award`): no transaction of its own.
    await Promise.all([payment, extendPlan(userId, "pro", 30, now)]);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { renewsAt: true } });
    assert.equal(row.renewsAt?.getTime(), now.getTime() + 60 * DAY_MS);
  } finally {
    await prisma.user.delete({ where: { id: userId } });
  }
});

test("team seats are bought for a term, and a lapsed term is a lapsed seat", { skip: !database }, async () => {
  const now = new Date();
  const ownerId = await buyer(-13, "billing-db-test-owner");
  try {
    const team = { item: "team", term: "month", seats: 3, credits: 0 } as const;
    await applyPurchase(ownerId, team, "heleket-db-test-team", now);

    const account = await accountFor(ownerId);
    assert.equal(account.kind, "workspace");
    assert.equal(account.tier, "team");
    // The seats paid for, not the one member the workspace has so far.
    assert.equal(account.seats, 3);
    assert.equal(account.analyses, PLANS.team.analyses * 3);
    assert.equal(account.renewsAt?.getTime(), now.getTime() + 30 * DAY_MS);

    // The same seats again extend the term; a different count starts it over.
    await applyPurchase(ownerId, team, "heleket-db-test-team-2", now);
    assert.equal((await accountFor(ownerId)).renewsAt?.getTime(), now.getTime() + 60 * DAY_MS);
    await applyPurchase(ownerId, { ...team, seats: 4 }, "heleket-db-test-team-3", now);
    const resized = await accountFor(ownerId);
    assert.equal(resized.seats, 4);
    assert.equal(resized.renewsAt?.getTime(), now.getTime() + 30 * DAY_MS);
    assert.equal(await prisma.workspace.count({ where: { members: { some: { userId: ownerId } } } }), 1);

    await prisma.workspace.update({
      where: { id: resized.id },
      data: { renewsAt: new Date(now.getTime() - 1000) },
    });
    // The row is still there, and it is no pool: one seat of the owner's own
    // plan, not free times the four seats the team once paid for.
    const lapsed = await accountFor(ownerId);
    assert.equal(lapsed.kind, "user");
    assert.equal(lapsed.tier, "free");
    assert.equal(lapsed.analyses, PLANS.free.analyses);
    assert.equal(await userTier(ownerId), "free");

    // So a personal plan still running underneath is what the owner is on again.
    await prisma.user.update({
      where: { id: ownerId },
      data: { plan: "solo", renewsAt: new Date(now.getTime() + 100 * DAY_MS) },
    });
    assert.equal((await accountFor(ownerId)).tier, "solo");
    assert.equal(await userTier(ownerId), "solo");
  } finally {
    await prisma.workspace.deleteMany({ where: { members: { some: { userId: ownerId } } } });
    await prisma.user.delete({ where: { id: ownerId } });
  }
});

test("a plan that would cut a running one short is refused, and the same plan still stacks", { skip: !database }, async () => {
  const now = new Date();
  const userId = await buyer(-101, "billing-db-test-switcher");
  const until = (days: number) => new Date(now.getTime() + days * DAY_MS);
  try {
    assert.equal(await planRefusal(userId, "pro", now), undefined);

    // Three hundred paid days of Solo: more Solo stacks on them (`extendPlan`),
    // and Pro would turn them into a hundred and fifty of Pro, which is not the
    // month that was chosen, so it is refused in words that name what is
    // running and until when.
    await prisma.user.update({ where: { id: userId }, data: { plan: "solo", renewsAt: until(300) } });
    assert.equal(await planRefusal(userId, "solo", now), undefined);
    assert.equal(
      await planRefusal(userId, "pro", now),
      `this account is on Solo until ${until(300).toISOString().slice(0, 10)} — another plan would replace those days, not add to them`,
    );

    // The last day is not worth stopping anybody for.
    await prisma.user.update({ where: { id: userId }, data: { renewsAt: until(0.5) } });
    assert.equal(await planRefusal(userId, "pro", now), undefined);

    // A plan with no end date would only be given one, whichever plan it is.
    await prisma.user.update({ where: { id: userId }, data: { renewsAt: null } });
    assert.match((await planRefusal(userId, "solo", now)) ?? "", /no end date/);

    // A running seat hides any personal plan; a lapsed one hides nothing.
    await prisma.user.update({ where: { id: userId }, data: { plan: "free" } });
    await applyPurchase(userId, { item: "team", term: "month", seats: 2, credits: 0 }, "heleket-db-test-switch", now);
    assert.match((await planRefusal(userId, "pro", now)) ?? "", /owns a team/);
    await prisma.workspace.updateMany({
      where: { members: { some: { userId } } },
      data: { renewsAt: new Date(now.getTime() - 1000) },
    });
    assert.equal(await planRefusal(userId, "pro", now), undefined);
  } finally {
    await prisma.workspace.deleteMany({ where: { members: { some: { userId } } } });
    await prisma.user.delete({ where: { id: userId } });
  }
});

test("a different plan that is paid for anyway carries the rest of the term over at list price", {
  skip: !database,
}, async () => {
  const now = new Date();
  const userId = await buyer(-109, "billing-db-test-two-invoices");
  try {
    // Two invoices opened on free, both paid: the refusal never saw the second
    // one coming. A Solo year lands, then a Pro month.
    await applyPurchase(userId, { item: "solo", term: "year", seats: 1, credits: 0 }, "heleket-db-test-solo-year", now);
    await applyPurchase(userId, { item: "pro", term: "month", seats: 1, credits: 0 }, "heleket-db-test-pro-month", now);
    const pro = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { plan: true, renewsAt: true } });
    assert.equal(pro.plan, "pro");
    // 365 days at $12 are worth 182.5 at $24, and the paid month goes on top.
    assert.equal(pro.renewsAt?.getTime(), now.getTime() + (182.5 + 30) * DAY_MS);

    // And back down: the 212.5 Pro days are worth twice as many of Solo.
    await applyPurchase(userId, { item: "solo", term: "month", seats: 1, credits: 0 }, "heleket-db-test-solo-month", now);
    const solo = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { plan: true, renewsAt: true } });
    assert.equal(solo.plan, "solo");
    assert.equal(solo.renewsAt?.getTime(), now.getTime() + (2 * 212.5 + 30) * DAY_MS);
  } finally {
    await prisma.user.delete({ where: { id: userId } });
  }
});
