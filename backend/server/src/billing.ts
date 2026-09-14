import { PLANS, cycleWindow, parseTier } from "./account.js";
import type { Tier } from "./account.js";
import { reposOf } from "./auth.js";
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
  /**
   * The most analyses this run may count as: what the plan has left plus the
   * credits behind it, 0 when the run is refused. A session that would need
   * more parts is read in fewer rather than taking the account below zero.
   */
  budget: number;
  /** How much of `budget` the plan covers. Credits pay only for what lies past it. */
  planLeft: number;
  /**
   * Who pays in credits for whatever the plan does not cover. The queue debits
   * it once the run has actually called the model — see `spendCredit`.
   */
  creditPayerId?: string;
}

/**
 * Who pays for a run: one person on their own plan, or a workspace whose seats
 * share one pool.
 *
 * The two are the same shape on purpose. Everything downstream — the cycle
 * counter, the credit balance, the account screen — asks the same questions of
 * a team as of a person, and the only difference is how many people's
 * repositories the counter covers and how many seats multiply the allowance.
 */
export interface BillingAccount {
  /** The workspace id, or the user's own id when there is no workspace. */
  id: string;
  kind: "user" | "workspace";
  tier: Tier;
  /** Everyone whose runs draw on this pool, and whose credits may pay for one. */
  memberIds: string[];
  /** Seats. Always 1 outside a workspace. */
  seats: number;
  /** Paid model runs this pool may spend per cycle: per seat for a workspace. */
  analyses: number;
}

function accountOf(
  userId: string,
  plan: string | null | undefined,
  members?: readonly string[],
  workspaceId?: string,
): BillingAccount {
  const tier = parseTier(plan);
  const memberIds = members && members.length > 0 ? [...members] : [userId];
  const seats = workspaceId ? memberIds.length : 1;
  return {
    id: workspaceId ?? userId,
    kind: workspaceId ? "workspace" : "user",
    tier,
    memberIds,
    seats,
    // Seats share one pool rather than holding a share each: a team where one
    // person pushes all month is the normal shape of a team, and per-seat
    // counters would stop them while the rest of the pool sat unused.
    analyses: PLANS[tier].analyses * seats,
  };
}

/**
 * The accounts behind a set of people, deduplicated: two members of one
 * workspace are one account and must not be counted, or charged, twice.
 */
export async function billingAccounts(
  userIds: readonly string[],
): Promise<BillingAccount[]> {
  const owners = [...new Set(userIds)];
  if (owners.length === 0) return [];

  const seats = await prisma.membership.findMany({
    where: { workspace: { members: { some: { userId: { in: owners } } } } },
    select: { userId: true, workspaceId: true, workspace: { select: { plan: true } } },
  });

  const byWorkspace = new Map<string, { plan: string; members: string[] }>();
  for (const seat of seats) {
    const entry = byWorkspace.get(seat.workspaceId) ?? { plan: seat.workspace.plan, members: [] };
    entry.members.push(seat.userId);
    byWorkspace.set(seat.workspaceId, entry);
  }

  const inWorkspace = new Set(seats.map((seat) => seat.userId));
  const alone = owners.filter((id) => !inWorkspace.has(id));
  const rows =
    alone.length === 0
      ? []
      : await prisma.user.findMany({ where: { id: { in: alone } }, select: { id: true, plan: true } });

  const accounts = [...byWorkspace].map(([workspaceId, entry]) =>
    accountOf(entry.members[0]!, entry.plan, entry.members, workspaceId),
  );
  for (const row of rows) accounts.push(accountOf(row.id, row.plan));
  return accounts;
}

/** The account one person's own screens are measured against. */
export async function accountFor(userId: string): Promise<BillingAccount> {
  const [account] = await billingAccounts([userId]);
  // Only if the row vanished between the token check and here.
  return account ?? accountOf(userId, "free");
}

/**
 * Paid runs this pool has spent since `since`.
 *
 * Counted over the repositories its members have uploaded sessions for, which
 * is the same scope the account screen counts (`routes/account.ts:prCounts`) —
 * the gate and the number it shows must not tell two stories.
 *
 * ponytail: two people outside a workspace working in one repository therefore
 * still share one counter. A workspace is the answer to that; the honest fix
 * for the rest is an owner on `Analysis`.
 */
export async function poolUsage(account: BillingAccount, since: Date): Promise<number> {
  const repos = await reposOf(account.memberIds);
  if (repos.length === 0) return 0;
  // Summed, not counted: a long run is several analyses on one row.
  const { _sum } = await prisma.analysis.aggregate({
    where: { repoFullName: { in: repos }, createdAt: { gte: since }, ...PAID },
    _sum: { charged: true },
  });
  return _sum.charged ?? 0;
}

/**
 * Credits on this pool. One credit is one paid analysis — the unit the plan is
 * already counted in, so nobody has to know what a model call cost that week.
 */
export async function creditBalance(userIds: readonly string[]): Promise<number> {
  const holder = await creditHolders(userIds);
  return holder.reduce((total, row) => total + row.balance, 0);
}

/** Who in the pool still has credits, richest first. Empty when nobody does. */
async function creditHolders(
  userIds: readonly string[],
): Promise<{ userId: string; balance: number }[]> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return [];
  const groups = await prisma.creditEntry.groupBy({
    by: ["userId"],
    where: { userId: { in: ids } },
    _sum: { delta: true },
  });
  return groups
    .map((group) => ({ userId: group.userId, balance: group._sum.delta ?? 0 }))
    .filter((row) => row.balance > 0)
    .sort((a, b) => b.balance - a.balance);
}

/**
 * Credits spent on one run: one for each analysis it counted as past what the
 * plan had left. Written after the cascade rather than at the gate: only then
 * is it known that the model was actually called and how much it read, and a
 * reservation that had to be refunded for every free exit would be the same
 * ledger twice.
 *
 * ponytail: no lock. Two runs of one account starting at the same moment can
 * both see the last credits and both spend them, leaving the balance below
 * zero; the next grant absorbs it. A `SELECT … FOR UPDATE` on the holder is the
 * fix when accounts run several analyses in parallel.
 */
export async function spendCredit(userId: string, analysisId: string, count = 1): Promise<void> {
  await prisma.creditEntry.create({
    data: { userId, delta: -count, reason: "spend", analysisId },
  });
}

/** Credits arriving: a purchase once a provider exists, a grant from the script until then. */
export async function grantCredits(
  userId: string,
  amount: number,
  note?: string,
): Promise<number> {
  await prisma.creditEntry.create({
    data: { userId, delta: amount, reason: "grant", note: note ?? null },
  });
  return creditBalance([userId]);
}

/**
 * May the cascade spend a model call on this pull request?
 *
 * Allowed if any one of the accounts that uploaded a session for it still has
 * room: a pull request two people worked on should not stop because the second
 * of them ran out. A credit is the last resort, and only on a plan that may
 * hold credits at all (`PLANS[tier].credits`) — a free account that was granted
 * some keeps them until it upgrades.
 */
export async function checkQuota(
  userIds: readonly string[],
  repoFullName: string,
  prNumber: number,
  now: Date = new Date(),
): Promise<QuotaVerdict> {
  const cycle = cycleWindow(now);
  const accounts = await billingAccounts(userIds);

  // An empty list cannot happen from the queue — a matched session has an owner
  // — but a plan has to be named for the row either way.
  const best = accounts.reduce<BillingAccount | undefined>(
    (widest, account) => (!widest || account.analyses > widest.analyses ? account : widest),
    undefined,
  );
  const tier = best?.tier ?? "free";

  // Cheapest check first, and the one a single loud pull request trips: the
  // per-run cap is what stops one branch pushed forty times from eating a month.
  // Credits do not lift it — it is not about the money but about one pull
  // request being worth at most so many opinions.
  const onPr = await prisma.analysis.count({
    where: { repoFullName, prNumber, createdAt: { gte: cycle.start }, ...PAID },
  });
  if (onPr >= PLANS[tier].runsPerPr) {
    return { allowed: false, block: "pull_request", tier, budget: 0, planLeft: 0 };
  }

  let plan: { tier: Tier; left: number } | undefined;
  for (const account of accounts) {
    const left = account.analyses - (await poolUsage(account, cycle.start));
    if (left > 0) {
      plan = { tier: account.tier, left };
      break;
    }
  }
  const planLeft = plan?.left ?? 0;

  // Asked even while the plan has room: a long run can count as more analyses
  // than the plan has left, and credits are what covers the rest.
  for (const account of accounts) {
    if (!PLANS[account.tier].credits) continue;
    const [holder] = await creditHolders(account.memberIds);
    if (holder) {
      return {
        allowed: true,
        tier: plan?.tier ?? account.tier,
        budget: planLeft + holder.balance,
        planLeft,
        creditPayerId: holder.userId,
      };
    }
  }

  if (plan) return { allowed: true, tier: plan.tier, budget: planLeft, planLeft };
  return { allowed: false, block: "cycle", tier, budget: 0, planLeft: 0 };
}
