import { randomBytes } from "node:crypto";
import { PLANS, parseTier } from "./account.js";
import type { Tier } from "./account.js";
import { extendPlan, grantCredits, planRefusal } from "./billing.js";
import { prisma } from "./db.js";

/**
 * Codes: what a campaign hands out, and what one account hands another.
 *
 * Two kinds, one table (`schema.prisma:PromoCode`). A promotional code is
 * minted by an admin and typed in by whoever saw the advert; a referral code
 * belongs to an account and is minted the first time that account looks at its
 * own link. They differ in who may issue them, not in what redeeming one does.
 *
 * What a code is worth is denominated in the two things this product already
 * counts: credits, which are analyses past the allowance (`billing.ts`), and a
 * plan for a number of days. Nothing here knows about money, because nothing
 * here has to — there is no provider yet, and a code is not a purchase.
 */

/**
 * Crockford's alphabet: the digits and the letters that cannot be misread as
 * one. `I`, `L`, `O` and `U` are gone — the first three because a code is read
 * off a slide or a sticker before it is typed, and `U` because Crockford drops
 * it and a 32-character alphabet is what makes the draw below uniform.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Ten characters of it: fifty bits, which no rate limiter has to defend. */
const CODE_LENGTH = 10;

/**
 * A code nobody can guess. `256 % 32 === 0`, so masking a byte to five bits is
 * a uniform draw and needs no rejection loop.
 */
export function generateCode(length = CODE_LENGTH): string {
  const bytes = randomBytes(length);
  let code = "";
  for (const byte of bytes) code += ALPHABET[byte & 31];
  return code;
}

/**
 * What a typed code means, or nothing.
 *
 * Upper case, because `habr50` and `HABR50` are the same code on every poster
 * that ever printed one, and the column is unique. The shape is deliberately
 * wider than `generateCode` produces: a campaign code is written by a human
 * (`LAUNCH-2026`), and only the generated ones stay inside the alphabet.
 */
export function normalizeCode(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const code = value.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code)) return undefined;
  return code;
}

/** Why a code did nothing. The wording for each is the route's (`routes/codes.ts`). */
export type RedeemRefusal =
  | "unknown"
  | "revoked"
  | "expired"
  | "exhausted"
  | "own"
  | "already";

/** Just enough of a code to judge it. Kept narrow so the rule can be tested without rows. */
export interface RedeemableCode {
  id: string;
  createdById: string;
  revokedAt: Date | null;
  expiresAt: Date | null;
  maxRedemptions: number | null;
}

/**
 * May this account redeem this code? Pure: every input is already in hand by
 * the time it is asked, and the answer is the same whether it is asked of a row
 * or of a test.
 *
 * The order is the order a reader would want to be told in — a code that does
 * not exist is not "expired" — and `own` comes before `already` because a
 * referral code's owner is refused for a reason that will never change.
 */
export function redeemVerdict(
  code: RedeemableCode | null | undefined,
  userId: string,
  redeemed: number,
  redeemedByThisUser: boolean,
  now: Date,
): RedeemRefusal | undefined {
  if (!code) return "unknown";
  if (code.revokedAt) return "revoked";
  if (code.expiresAt && code.expiresAt.getTime() <= now.getTime()) return "expired";
  if (code.createdById === userId) return "own";
  if (redeemedByThisUser) return "already";
  if (code.maxRedemptions !== null && redeemed >= code.maxRedemptions) return "exhausted";
  return undefined;
}

/**
 * What the invited account gets for arriving: five analyses, one free cycle's
 * worth (`PLANS.free.analyses`). They wait for a paid plan — credits are spent
 * only on one (`billing.ts:checkQuota`) — so on free they are a head start on
 * the first paid month, not extra runs.
 *
 * The other end of a referral is not a number here at all. Whoever invited them
 * earns a share of everything they ever pay (`account.ts:REFERRAL_SHARE`,
 * `billing.ts:payReferrer`), which is the half that cannot be farmed: a GitHub
 * account is free to make and a card charge is not.
 */
export const REFERRAL_SIGNUP_CREDITS = 5;

/** What redeeming gave. The route prints it; nothing branches on it. */
export interface Award {
  grant: "credits" | "plan";
  credits?: number;
  plan?: Tier;
  /** When a plan grant runs out. Null for credits, which do not expire. */
  until?: string;
}

/**
 * Hand out what the code promises.
 *
 * Credits go through the same ledger a purchase would (`billing.ts`), with the
 * code in the note: every question anyone will ask about a credit is
 * historical, and "which campaign was this" is one of them. A plan goes through
 * the same function a subscription payment does (`billing.ts:extendPlan`) —
 * being put on a plan until a date is one operation however it was paid for.
 *
 * Neither writes a `Payment`: nothing was charged, and a referral share of a
 * free month would be a share of nothing.
 */
async function award(
  userId: string,
  code: { grant: string; credits: number | null; plan: string | null; days: number | null; code: string },
  now: Date,
): Promise<Award> {
  if (code.grant === "credits") {
    const credits = code.credits ?? 0;
    await grantCredits(userId, credits, `code ${code.code}`, "promo");
    return { grant: "credits", credits };
  }

  const tier = parseTier(code.plan);
  const until = await extendPlan(userId, tier, code.days ?? 0, now);
  return { grant: "plan", plan: tier, until: until.toISOString() };
}

export interface Redeemed {
  refusal?: RedeemRefusal;
  /** The code is fine and the account is not: what redeeming it now would cost, in words. */
  conflict?: string;
  award?: Award;
  kind?: string;
}

/**
 * One account redeeming one code.
 *
 * ponytail: `maxRedemptions` is counted and then checked, so two people
 * redeeming the last seat of a campaign at the same moment can both get it. The
 * ceiling is a marketing number and overshooting it by one costs one credit
 * grant; a `SELECT … FOR UPDATE` on the code row is the fix if a campaign ever
 * hands out something that cannot be overspent. The races that would matter
 * are closed in the database instead: the same account redeeming one code twice
 * by `@@unique([codeId, userId])`, and two referral links at once by a lock on
 * the account's row (below).
 */
export async function redeemCode(userId: string, typed: string, now = new Date()): Promise<Redeemed> {
  const code = normalizeCode(typed);
  if (!code) return { refusal: "unknown" };

  const row = await prisma.promoCode.findUnique({ where: { code } });
  const [redeemed, mine] = row
    ? await Promise.all([
        prisma.redemption.count({ where: { codeId: row.id } }),
        prisma.redemption.count({ where: { codeId: row.id, userId } }),
      ])
    : [0, 0];

  const refusal = redeemVerdict(row, userId, redeemed, mine > 0, now);
  if (refusal || !row) return { refusal: refusal ?? "unknown" };

  // Asked before the redemption is written, so a refused code is still there to
  // redeem once the plan in its way has ended.
  if (row.grant === "plan") {
    const conflict = await planRefusal(userId, parseTier(row.plan), now);
    if (conflict) return { conflict };
  }

  let written: boolean;
  try {
    written = await prisma.$transaction(async (tx) => {
      // One invitation per account, ever. Not a rule about this code but about
      // the kind: referral codes are public links, so without it an account
      // could collect the signup credits from every link it could find — and
      // being invited twice is not a thing that happens anyway. Two links are
      // two codes, which the unique index does not cover, so the count and the
      // insert run under a lock on the account's row: redemptions sent together
      // wait for each other instead of all counting none.
      if (row.kind === "referral") {
        await tx.$queryRaw`SELECT 1 FROM "User" WHERE id = ${userId} FOR UPDATE`;
        const invited = await tx.redemption.count({
          where: { userId, code: { kind: "referral" } },
        });
        if (invited > 0) return false;
      }
      await tx.redemption.create({ data: { codeId: row.id, userId } });
      return true;
    });
  } catch {
    // The unique index, which is the only thing this can be: the account
    // clicked twice and the second click is the one that lost.
    return { refusal: "already" };
  }
  if (!written) return { refusal: "already" };

  return { award: await award(userId, { ...row, code }, now), kind: row.kind };
}

/**
 * This account's referral code, minted on first sight of its own link.
 *
 * Minted lazily rather than at sign-up: most accounts never open the link, and
 * a row per account that never earns anything is a row for nothing. The unique
 * index on `code` is what makes the retry below correct rather than hopeful.
 */
export async function referralCodeFor(userId: string): Promise<string> {
  const existing = await prisma.promoCode.findFirst({
    where: { createdById: userId, kind: "referral", revokedAt: null },
    select: { code: true },
  });
  if (existing) return existing.code;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const code = generateCode();
    try {
      await prisma.promoCode.create({
        data: {
          code,
          kind: "referral",
          grant: "credits",
          credits: REFERRAL_SIGNUP_CREDITS,
          createdById: userId,
        },
      });
      return code;
    } catch {
      // Fifty bits collided, or two tabs asked at once. Either way the next
      // draw is a different code, and the loop below the third one gives up.
    }
  }
  const row = await prisma.promoCode.findFirst({
    where: { createdById: userId, kind: "referral", revokedAt: null },
    select: { code: true },
  });
  if (!row) throw new Error("could not mint a referral code");
  return row.code;
}

/**
 * What the account screen says about a referral code: how many accounts took
 * it, and what it has actually paid.
 *
 * `earned` is read off the credit ledger rather than counted from redemptions,
 * because the two no longer match: a share is paid per payment, so one invited
 * account that subscribes every month pays out every month
 * (`billing.ts:payReferrer`), and an invited account that never pays anything
 * pays out nothing.
 */
export async function referralStats(
  userId: string,
): Promise<{ invited: number; earned: number }> {
  const code = await prisma.promoCode.findFirst({
    where: { createdById: userId, kind: "referral" },
    select: { id: true },
  });
  if (!code) return { invited: 0, earned: 0 };
  const [invited, paid] = await Promise.all([
    prisma.redemption.count({ where: { codeId: code.id } }),
    prisma.creditEntry.aggregate({
      where: { userId, reason: "referral" },
      _sum: { delta: true },
    }),
  ]);
  return { invited, earned: paid._sum.delta ?? 0 };
}

/** What an admin may mint. Validated here so the route and the script agree. */
export interface CodeSpec {
  code?: string;
  grant: "credits" | "plan";
  credits?: number;
  plan?: string;
  days?: number;
  maxRedemptions?: number;
  expiresInDays?: number;
  note?: string;
}

/**
 * A campaign code, minted by an admin.
 *
 * Everything a code promises has to be a number this product can keep: credits
 * are analyses, and a plan grant has to name a plan that exists and a number of
 * days. A spec that does not is refused here rather than stored and discovered
 * by whoever typed the code into the box.
 */
export async function issueCode(
  adminId: string,
  spec: CodeSpec,
  now = new Date(),
): Promise<{ code?: string; error?: string }> {
  const code = spec.code ? normalizeCode(spec.code) : generateCode();
  if (!code) return { error: "the code may only hold letters, digits and dashes" };

  const data: {
    code: string;
    kind: string;
    grant: string;
    createdById: string;
    credits?: number;
    plan?: string;
    days?: number;
    maxRedemptions?: number;
    expiresAt?: Date;
    note?: string;
  } = { code, kind: "promo", grant: spec.grant, createdById: adminId };

  if (spec.grant === "credits") {
    if (!Number.isInteger(spec.credits) || (spec.credits ?? 0) <= 0) {
      return { error: "credits must be a positive whole number" };
    }
    data.credits = spec.credits;
  } else if (spec.grant === "plan") {
    const tier = parseTier(spec.plan);
    // `parseTier` answers `free` for anything it does not know, which is the
    // cautious direction everywhere else and a silent no-op here.
    if (tier === "free" || !(tier in PLANS)) return { error: "plan must be solo, pro or team" };
    if (!Number.isInteger(spec.days) || (spec.days ?? 0) <= 0) {
      return { error: "days must be a positive whole number" };
    }
    data.plan = tier;
    data.days = spec.days;
  } else {
    return { error: "grant must be credits or plan" };
  }

  if (spec.maxRedemptions !== undefined) {
    if (!Number.isInteger(spec.maxRedemptions) || spec.maxRedemptions <= 0) {
      return { error: "maxRedemptions must be a positive whole number" };
    }
    data.maxRedemptions = spec.maxRedemptions;
  }
  if (spec.expiresInDays !== undefined) {
    if (!Number.isInteger(spec.expiresInDays) || spec.expiresInDays <= 0) {
      return { error: "expiresInDays must be a positive whole number" };
    }
    data.expiresAt = new Date(now.getTime() + spec.expiresInDays * 24 * 60 * 60 * 1000);
  }
  if (spec.note) data.note = spec.note;

  try {
    await prisma.promoCode.create({ data });
  } catch {
    return { error: `${code} already exists` };
  }
  return { code };
}
