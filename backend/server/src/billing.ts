import { PLANS, cycleWindow, parseTier } from "./account.js";
import type { Tier } from "./account.js";
import { userRepos } from "./auth.js";
import { prisma } from "./db.js";

/**
 * What a plan is allowed to spend, asked where the money is about to be spent.
 *
 * `account.ts` stays pure and holds the numbers; this is the half that reads
 * rows. It lives apart from `routes/account.ts` because the queue asks the same
 * question and a worker importing a route would be the wrong direction.
 *
 * A run counts against the plan when it called the model, and the record of
 * that is `tokensIn` — written for every run whatever the outcome, and zero for
 * exactly the runs that were free: `reused`, a pull request stage 0 found
 * nothing in, and one with no session at all. `costUsd` would be the more
 * obvious test and is the wrong one: it is zero for any model missing from
 * `llm.ts:PRICE_PER_MTOK`, so an unpriced model would bill as free.
 */
const PAID = { tokensIn: { gt: 0 } } as const;

/** Why the cascade was not allowed to run. Stored on the row, printed in the log. */
export type QuotaBlock = "cycle" | "pull_request";

export interface QuotaVerdict {
  allowed: boolean;
  block?: QuotaBlock;
  /** The most generous plan among the accounts that could pay for this run. */
  tier: Tier;
}

/**
 * Counted over the repositories the account has uploaded sessions for, which is
 * the same scope the account screen counts (`routes/account.ts:prCounts`) — the
 * gate and the number it shows must not tell two stories.
 *
 * ponytail: two people working in one repository therefore share one counter.
 * That is the shape of the product rather than an accident — a personal plan
 * assumes personal repositories and a shared one is what Team is for — but when
 * seats arrive the honest fix is an owner on `Analysis`, not a wider scope here.
 */
export async function paidRunsInCycle(userId: string, since: Date): Promise<number> {
  const repos = await userRepos(userId);
  if (repos.length === 0) return 0;
  return prisma.analysis.count({
    where: { repoFullName: { in: repos }, createdAt: { gte: since }, ...PAID },
  });
}

/**
 * May the cascade spend a model call on this pull request?
 *
 * Allowed if any one of the accounts that uploaded a session for it still has
 * room: a pull request two people worked on should not stop because the second
 * of them ran out. Whoever is left paying is the question seats answer, and
 * seats do not exist yet.
 */
export async function checkQuota(
  userIds: readonly string[],
  repoFullName: string,
  prNumber: number,
  now: Date = new Date(),
): Promise<QuotaVerdict> {
  const cycle = cycleWindow(now);
  const owners = [...new Set(userIds)];

  const rows = await prisma.user.findMany({
    where: { id: { in: owners } },
    select: { id: true, plan: true },
  });
  const tiers = rows.map((row) => parseTier(row.plan));
  // An empty list cannot happen from the queue — a matched session has an owner
  // — but a plan has to be named for the row either way.
  const best = tiers.reduce<Tier>(
    (widest, tier) => (PLANS[tier].analyses > PLANS[widest].analyses ? tier : widest),
    "free",
  );

  // Cheapest check first, and the one a single loud pull request trips: the
  // per-run cap is what stops one branch pushed forty times from eating a month.
  const onPr = await prisma.analysis.count({
    where: { repoFullName, prNumber, createdAt: { gte: cycle.start }, ...PAID },
  });
  if (onPr >= PLANS[best].runsPerPr) return { allowed: false, block: "pull_request", tier: best };

  for (const row of rows) {
    const tier = parseTier(row.plan);
    const used = await paidRunsInCycle(row.id, cycle.start);
    if (used < PLANS[tier].analyses) return { allowed: true, tier };
  }
  return { allowed: false, block: "cycle", tier: best };
}
