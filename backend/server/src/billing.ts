import {
  PLANS,
  PLAN_PRICE_USD,
  REFERRAL_SHARE,
  TERM_DAYS,
  cycleWindow,
  effectiveTier,
  parseTier,
  purchaseNote,
  purchasePrice,
  referralShareCredits,
} from "./account.js";
import type { Purchase, Tier } from "./account.js";
import { reposOf } from "./auth.js";
import { prisma } from "./db.js";
import type { Prisma } from "./generated/prisma/client.js";

const DAY_MS = 24 * 60 * 60 * 1000;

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
  /** When the plan this pool is on ends: the workspace's term for a seat. Null is no end. */
  renewsAt: Date | null;
  /** Paid model runs this pool may spend per cycle: per seat for a workspace. */
  analyses: number;
}

function accountOf(
  userId: string,
  plan: string | null | undefined,
  renewsAt: Date | null | undefined,
  members?: readonly string[],
  workspace?: { id: string; seats: number | null },
): BillingAccount {
  // A plan ends on a date — granted by a code, paid for a term — and the gate
  // has to see that end the moment it passes, not the next time anything
  // writes the row.
  const tier = effectiveTier(plan, renewsAt, new Date());
  const memberIds = members && members.length > 0 ? [...members] : [userId];
  // The seats paid for; a workspace the script made has its members instead.
  const seats = workspace ? (workspace.seats ?? memberIds.length) : 1;
  return {
    id: workspace?.id ?? userId,
    kind: workspace ? "workspace" : "user",
    tier,
    memberIds,
    seats,
    renewsAt: renewsAt ?? null,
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

  // A seat ends with the workspace's term, and nothing deletes the row when it
  // does. A lapsed workspace is therefore no pool at all: its members are back
  // on their own plans, a seat each — read the way `auth.ts:userTier` reads it,
  // and not as free times the seats it once paid for.
  const now = new Date();
  const seats = (
    await prisma.membership.findMany({
      where: { workspace: { members: { some: { userId: { in: owners } } } } },
      select: {
        userId: true,
        workspaceId: true,
        workspace: { select: { plan: true, seats: true, renewsAt: true } },
      },
    })
  ).filter((seat) => effectiveTier(seat.workspace.plan, seat.workspace.renewsAt, now) !== "free");

  const byWorkspace = new Map<
    string,
    { workspace: { plan: string; seats: number | null; renewsAt: Date | null }; members: string[] }
  >();
  for (const seat of seats) {
    const entry = byWorkspace.get(seat.workspaceId) ?? { workspace: seat.workspace, members: [] };
    entry.members.push(seat.userId);
    byWorkspace.set(seat.workspaceId, entry);
  }

  const inWorkspace = new Set(seats.map((seat) => seat.userId));
  const alone = owners.filter((id) => !inWorkspace.has(id));
  const rows =
    alone.length === 0
      ? []
      : await prisma.user.findMany({
          where: { id: { in: alone } },
          select: { id: true, plan: true, renewsAt: true },
        });

  // A running seat wins over its holder's own plan, whatever that one says.
  const accounts = [...byWorkspace].map(([workspaceId, { workspace, members }]) =>
    accountOf(members[0]!, workspace.plan, workspace.renewsAt, members, {
      id: workspaceId,
      seats: workspace.seats,
    }),
  );
  for (const row of rows) accounts.push(accountOf(row.id, row.plan, row.renewsAt));
  return accounts;
}

/** The account one person's own screens are measured against. */
export async function accountFor(userId: string): Promise<BillingAccount> {
  const [account] = await billingAccounts([userId]);
  // Only if the row vanished between the token check and here.
  return account ?? accountOf(userId, "free", null);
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

/**
 * Credits arriving outside a payment: a grant from the script or a code
 * somebody redeemed. A bought pack is written inside `applyPurchase`'s
 * transaction instead.
 *
 * `reason` is what the ledger will be read back by — "grant", "promo",
 * "referral" — and free text for the same reason `User.plan` is: the list grows
 * faster than a migration per entry in it would be worth.
 */
export async function grantCredits(
  userId: string,
  amount: number,
  note?: string,
  reason = "grant",
): Promise<number> {
  await prisma.creditEntry.create({
    data: { userId, delta: amount, reason, note: note ?? null },
  });
  return creditBalance([userId]);
}

/**
 * Put an account on a plan for a number of days, from now or from the end of
 * what it is already on.
 *
 * Extending rather than replacing: a code redeemed a week early should not eat
 * the week. The same plan stacks on the running term; a different one takes
 * what is left of it along, converted at list price (`PLAN_PRICE_USD`, the
 * numbers on /pricing), so ten days of Pro become twenty of Solo and nothing
 * paid for is lost. The checkout and a plan code refuse such a switch first
 * (`planRefusal`); this is the backstop for what lands anyway — two invoices
 * opened on free and both paid, or an account that changed between the invoice
 * and the payment. Every writer of the plan comes through here: a redeemed
 * code (`codes.ts`), a subscription payment and the payments script. `db` is
 * the payment's transaction; a caller without one gets its own, since the
 * lock below holds only inside one.
 */
export async function extendPlan(
  userId: string,
  plan: string,
  days: number,
  now = new Date(),
  db?: Prisma.TransactionClient,
): Promise<Date> {
  if (!db) return prisma.$transaction((tx) => extendPlan(userId, plan, days, now, tx));
  // A plain read does not wait for a payment's lock on the row, so a code
  // redeemed meanwhile would read the term that payment is extending and
  // write over its days.
  await db.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  const tier = parseTier(plan);
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { plan: true, renewsAt: true },
  });
  const standing = effectiveTier(user?.plan, user?.renewsAt, now);
  // Only a running term with an end has days to carry.
  const left = standing !== "free" && user?.renewsAt ? user.renewsAt.getTime() - now.getTime() : 0;
  const rate =
    standing === tier || standing === "free" || tier === "free"
      ? 1
      : PLAN_PRICE_USD[standing] / PLAN_PRICE_USD[tier];
  const until = new Date(now.getTime() + Math.floor(left * rate) + days * DAY_MS);
  await db.user.update({ where: { id: userId }, data: { plan: tier, renewsAt: until } });
  return until;
}

/**
 * Why putting this account on `plan` now would cost it something it already
 * has, or nothing. Asked before anything is spent — the checkout before the
 * invoice (`routes/billing.ts`), a plan code before it is redeemed
 * (`codes.ts`) — because `extendPlan` cannot refuse: the money has moved by then.
 *
 * A running seat wins over the personal plan (`auth.ts:userTier`), so a plan
 * put under one would run out unseen. A different plan does not stack on the
 * running term: `extendPlan` converts what is left of it at list price, so
 * whoever picks a Pro month while ten months of Solo are left would find five
 * of Pro instead — nothing lost, and not what they chose to buy. The switch
 * waits until the term is down to its last day. A plan with no end date has
 * nothing to stack on, only an end to put on it.
 */
export async function planRefusal(
  userId: string,
  plan: Tier,
  now = new Date(),
): Promise<string | undefined> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      plan: true,
      renewsAt: true,
      membership: { select: { role: true, workspace: { select: { plan: true, renewsAt: true } } } },
    },
  });
  const seat = user?.membership;
  if (seat && effectiveTier(seat.workspace.plan, seat.workspace.renewsAt, now) !== "free") {
    return seat.role === "owner"
      ? "this account owns a team — renew its seats instead"
      : "this account holds a team seat, and the team's owner renews it";
  }

  const standing = effectiveTier(user?.plan, user?.renewsAt, now);
  const until = user?.renewsAt;
  if (standing === "free") return undefined;
  if (until && (standing === plan || until.getTime() - now.getTime() <= DAY_MS)) return undefined;
  const name = standing[0]!.toUpperCase() + standing.slice(1);
  return until
    ? `this account is on ${name} until ${until.toISOString().slice(0, 10)} — another plan would replace those days, not add to them`
    : `this account is on ${name} with no end date, and a term would only put one on it`;
}

/**
 * Team seats for a term, on the workspace the payer owns — one is made for them
 * if they own none, named after their login, with nobody else in it yet.
 *
 * Extended from the end of the running term only when the seat count is the one
 * already paid for: days bought at three seats are not days at five. A
 * different count starts the term over.
 *
 * A payer holding somebody else's seat is moved out of it. The checkout refuses
 * that (`routes/billing.ts`), so this is a seat given between the invoice and
 * the payment, and the money still has to buy what it was paid for.
 */
async function extendWorkspace(
  db: Prisma.TransactionClient,
  userId: string,
  seats: number,
  days: number,
  now: Date,
): Promise<Date> {
  const seat = await db.membership.findUnique({
    where: { userId },
    select: { role: true, workspace: { select: { id: true, plan: true, seats: true, renewsAt: true } } },
  });

  if (seat?.role === "owner") {
    const { id, plan, renewsAt } = seat.workspace;
    const running =
      seat.workspace.seats === seats && parseTier(plan) === "team" && renewsAt && renewsAt > now;
    const until = new Date((running ? renewsAt : now).getTime() + days * DAY_MS);
    await db.workspace.update({ where: { id }, data: { plan: "team", seats, renewsAt: until } });
    return until;
  }

  if (seat) await db.membership.delete({ where: { userId } });
  const user = await db.user.findUnique({ where: { id: userId }, select: { githubLogin: true } });
  const until = new Date(now.getTime() + days * DAY_MS);
  await db.workspace.create({
    data: {
      name: user?.githubLogin ?? userId,
      plan: "team",
      seats,
      renewsAt: until,
      members: { create: { userId, role: "owner" } },
    },
  });
  return until;
}

/** What was bought. Subscriptions and credits are the only two things there are. */
export type PaymentKind = "subscription" | "credits";

/**
 * Money that changed hands outside the provider, recorded by the script
 * (`scripts/payments.ts`) so the referral share is paid on it all the same.
 *
 * What was bought is applied by the caller, not here: the script applies it
 * with `grantCredits` or `extendPlan`. A payment the provider confirmed goes
 * through `applyPurchase`, which writes the same row and applies it in one
 * transaction.
 */
export async function recordPayment(
  userId: string,
  kind: PaymentKind,
  amountUsd: number,
  note?: string,
): Promise<{ paymentId: string; referralCredits: number }> {
  const payment = await prisma.payment.create({
    data: { userId, kind, amountUsd: amountUsd.toFixed(2), note: note ?? null },
  });
  return { paymentId: payment.id, referralCredits: await payReferrer(payment.id) };
}

/**
 * A payment the provider confirmed: the `Payment` row and what it bought in
 * one transaction, then the referral share.
 *
 * Idempotent on the provider's id (`Payment.externalId`). A provider resends a
 * notice it is not sure landed, and two deliveries can arrive together; the
 * unique index makes the second insert fail inside the transaction that would
 * have extended the term, so no check both deliveries passed can extend it
 * twice. A repeat still asks `payReferrer`, idempotent itself, in case the
 * first delivery died between its commit and the share.
 */
export async function applyPurchase(
  userId: string,
  purchase: Purchase,
  externalId: string,
  now = new Date(),
): Promise<{ paymentId: string; duplicate: boolean; referralCredits: number }> {
  const note = purchaseNote(purchase);
  let paymentId: string;
  let duplicate = false;
  try {
    paymentId = await prisma.$transaction(async (tx) => {
      // One purchase per account at a time. Two different invoices paid
      // together would otherwise both read the same term, and the later write
      // would drop the earlier one's days, or both would open a workspace.
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      const payment = await tx.payment.create({
        data: {
          userId,
          kind: purchase.item === "credits" ? "credits" : "subscription",
          amountUsd: purchasePrice(purchase).toFixed(2),
          note,
          externalId,
        },
      });
      const days = TERM_DAYS[purchase.term];
      if (purchase.item === "credits") {
        await tx.creditEntry.create({
          data: { userId, delta: purchase.credits, reason: "purchase", note },
        });
      } else if (purchase.item === "team") {
        await extendWorkspace(tx, userId, purchase.seats, days, now);
      } else {
        await extendPlan(userId, purchase.item, days, now, tx);
      }
      return payment.id;
    });
  } catch (cause) {
    // Duck-typed: the generated client's error class is not worth importing for one code.
    if ((cause as { code?: unknown } | null)?.code !== "P2002") throw cause;
    const standing = await prisma.payment.findUnique({ where: { externalId }, select: { id: true } });
    if (!standing) throw cause;
    paymentId = standing.id;
    duplicate = true;
  }
  return { paymentId, duplicate, referralCredits: await payReferrer(paymentId, now) };
}

/**
 * The share of one payment owed to whoever invited the account that made it.
 *
 * Every payment, not the first: a referral is a cut of what the invited account
 * spends for as long as it spends anything, which is what makes handing the
 * link to someone who will actually use the product worth more than handing it
 * to a hundred accounts that will not.
 *
 * Idempotent on `Payment.referralPaidAt`, claimed with an `updateMany` before
 * the credits are written: a grant written twice is credits given twice, and
 * the stamp is the only half of this that cannot be repeated safely. Returns
 * the credits paid, or zero — which is the answer for almost every payment,
 * since most accounts arrived on nobody's link.
 */
export async function payReferrer(paymentId: string, now = new Date()): Promise<number> {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    select: { id: true, userId: true, amountUsd: true, referralPaidAt: true },
  });
  if (!payment || payment.referralPaidAt) return 0;

  // One per account by construction (`codes.ts:redeemCode`); ordered anyway, so
  // that rows written before that rule existed resolve to the first inviter
  // rather than to whichever row the database felt like returning.
  const invitation = await prisma.redemption.findFirst({
    where: { userId: payment.userId, code: { kind: "referral" } },
    orderBy: { createdAt: "asc" },
    select: { code: { select: { createdById: true, code: true } } },
  });
  if (!invitation) return 0;

  const credits = referralShareCredits(Number(payment.amountUsd.toString()));
  if (credits <= 0) return 0;

  const { count } = await prisma.payment.updateMany({
    where: { id: payment.id, referralPaidAt: null },
    data: { referralPaidAt: now },
  });
  if (count === 0) return 0;

  await grantCredits(
    invitation.code.createdById,
    credits,
    `referral ${invitation.code.code} — ${Math.round(REFERRAL_SHARE * 100)}% of $${Number(
      payment.amountUsd.toString(),
    ).toFixed(2)}`,
    "referral",
  );
  return credits;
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
