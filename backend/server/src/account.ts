import { signalsOf } from "./dashboard.js";

/**
 * The account screen: who this is, what they are on, and what their work has
 * cost. Pure, like `dashboard.ts` — every function here takes rows and returns
 * numbers, so the tests never open a connection.
 *
 * The split that matters is between the counters and the spend. A counter says
 * "since you signed up" and is therefore asked of SQL (`prisma.count`,
 * `groupBy`); the spend is a window and says so on the screen. Mixing the two
 * would print a number that quietly means "the last 500 runs".
 */

/** What a plan buys. Anything the column does not spell is `free` — the cautious way to be wrong. */
export type Tier = "free" | "solo" | "pro" | "team";

const TIERS = new Set<string>(["free", "solo", "pro", "team"]);

/**
 * `User.plan` is free text, so an unknown value has to mean something. It means
 * `free`: a typo that quietly hands out a paid plan is the expensive direction
 * to be wrong in, and the opposite is a support message.
 */
export function parseTier(plan: string | null | undefined): Tier {
  return typeof plan === "string" && TIERS.has(plan) ? (plan as Tier) : "free";
}

/**
 * The plan an account is actually on, which is the column only while the term
 * on it is still running.
 *
 * `User.renewsAt` is a plan's end date now that a code can grant one
 * (`codes.ts`), and a term that has run out has to stop meaning something. It
 * stops here, on the read, rather than in a nightly job that downgrades rows: a
 * plan nobody has read is a plan nobody has spent, and the job would be a
 * second thing to be wrong about the same date.
 *
 * `null` is a plan with no end — every account that was on one before codes
 * existed, and every account a provider will one day keep renewing.
 */
export function effectiveTier(
  plan: string | null | undefined,
  renewsAt: Date | null | undefined,
  now: Date,
): Tier {
  const tier = parseTier(plan);
  if (tier === "free" || !renewsAt) return tier;
  return renewsAt.getTime() > now.getTime() ? tier : "free";
}

/**
 * The avatar, from the numeric id rather than the login: GitHub keeps serving it
 * after a rename, which `https://github.com/<login>.png` does not. Nothing is
 * stored and nothing is fetched — the OAuth token is used once at sign-in and
 * never kept (`routes/auth.ts`), so there is no way to ask the API anyway.
 */
export function avatarUrl(githubId: number): string {
  return `https://avatars.githubusercontent.com/u/${githubId}?v=4`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Days until the plan renews, counted on the server for the same reason
 * `time.ts` formats timestamps there: the browser's clock is in the reader's
 * zone, and "renews in 0 days" computed in two zones is two different answers.
 *
 * `null` means there is no renewal date — a free account, or one no provider
 * has ever charged. `0` means the date has passed. Part of a day counts as a
 * day: something that renews in six hours has not renewed yet.
 */
export function daysLeft(renewsAt: Date | null | undefined, now: Date): number | null {
  if (!renewsAt) return null;
  const ms = renewsAt.getTime() - now.getTime();
  if (ms <= 0) return 0;
  return Math.ceil(ms / DAY_MS);
}

/** Just enough of a run to count what it found. */
export interface RunSignals {
  repoFullName: string;
  prNumber: number;
  createdAt: Date;
  signals: unknown;
}

/**
 * Findings across every pull request, counted once each.
 *
 * `Analysis` is one row per *run*, and a finding survives from run to run: five
 * pushes to one pull request carry the same signal five times. Summing the rows
 * multiplies the counter by however often the branch was pushed, so only the
 * newest run of each pull request is counted — the same rule the triage card
 * follows (`dashboard.ts:latestPerPr`), minus its assumption that rows arrive
 * newest first.
 */
export function countFindings(runs: readonly RunSignals[]): number {
  const newest = new Map<string, RunSignals>();
  for (const run of runs) {
    const key = `${run.repoFullName}#${run.prNumber}`;
    const seen = newest.get(key);
    if (!seen || run.createdAt.getTime() > seen.createdAt.getTime()) newest.set(key, run);
  }

  let total = 0;
  for (const run of newest.values()) total += signalsOf(run).length;
  return total;
}

/** How far back the spend panel looks. Named on screen: it is not "all time". */
export const SPEND_WEEKS = 12;

export function spendSince(now: Date, weeks = SPEND_WEEKS): Date {
  return new Date(now.getTime() - weeks * 7 * DAY_MS);
}

/**
 * A run as the spend panel reads it. `costUsd` arrives as a Prisma `Decimal`,
 * which is why the field is this loose: the conversion to a number happens here
 * (`numericCost`) and nowhere else, so a `Decimal` cannot reach the wire —
 * `JSON.stringify` would turn it into `{}` or a string depending on the driver.
 */
export interface SpendRow {
  outcome: string;
  costUsd: { toString(): string } | number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  durationMs: number | null;
}

export interface SpendSummary {
  /** The window, in weeks, so the screen can say what the numbers cover. */
  weeks: number;
  runs: number;
  reused: number;
  paid: number;
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  /** `null` when no run in the window recorded a duration. */
  medianDurationMs: number | null;
}

export function numericCost(value: SpendRow["costUsd"]): number {
  if (value === null || value === undefined) return 0;
  const cost = typeof value === "number" ? value : Number(value.toString());
  return Number.isFinite(cost) ? cost : 0;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle]!;
  return Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
}

/**
 * What the cascade has spent in the window.
 *
 * `reused` is the cache hit — an unchanged `candidateHash` answers without a
 * single model call (`queue.ts`). `paid` is the other end of the same fact:
 * runs that actually cost something, which is not every run that was not
 * reused — a pull request with no stage 0 candidates closes at zero too.
 */
export function spendSummary(rows: readonly SpendRow[], weeks = SPEND_WEEKS): SpendSummary {
  const summary: SpendSummary = {
    weeks,
    runs: rows.length,
    reused: 0,
    paid: 0,
    costUsd: 0,
    tokensIn: 0,
    tokensOut: 0,
    medianDurationMs: null,
  };

  const durations: number[] = [];
  for (const row of rows) {
    if (row.outcome === "reused") summary.reused += 1;
    const cost = numericCost(row.costUsd);
    if (cost > 0) summary.paid += 1;
    summary.costUsd += cost;
    summary.tokensIn += row.tokensIn ?? 0;
    summary.tokensOut += row.tokensOut ?? 0;
    if (row.durationMs !== null && row.durationMs !== undefined) durations.push(row.durationMs);
  }

  // Four decimals is what the column stores; the float sum above drifts past it.
  summary.costUsd = Number(summary.costUsd.toFixed(4));
  summary.medianDurationMs = median(durations);
  return summary;
}

/**
 * What one cycle of a plan includes.
 *
 * Constants in code rather than a `Plan` table: a table would be a migration
 * every time a price list that is still moving changes its mind, and nothing
 * here is per-account.
 *
 * The numbers come from measured production cost, not from a round figure. One
 * paid run costs USD 0.186 at the 90th percentile; the payment fee is 2%; and
 * the rule is that models may eat at most half of what a plan brings in:
 *
 *     analyses = price * 0.98 / 2 / 0.186
 *
 * Which is also why the prices on `/pricing` are $12, $24 and $18 a seat
 * rather than the rounder figures under them: at $10 a Solo subscriber who
 * spends their whole allowance costs more than half of what they pay.
 *
 * `analyses` is therefore the number that is enforced, and `prs` is the number
 * that is advertised — roughly what those analyses are worth in pull requests
 * at the measured 0.53 paid runs per pull request. Only the first is a promise
 * this code can keep, so it is also the one the account screen counts down.
 *
 * Paying by the year is eleven months for twelve, and it buys the same
 * allowance: the cycle is a calendar month whatever the subscription's term
 * (`cycleWindow`), so nothing in this table knows which one was bought. What
 * that costs is margin, not money — at 11/12 of the price the models' worst
 * case is 52% of the revenue rather than half, and their measured average is
 * 35%. The second half of the sizing rule is the one that has to hold on a
 * yearly price, and `account.test.ts` checks it there.
 */
export interface Plan {
  /** Paid model runs per cycle. The cap the cascade actually enforces. */
  analyses: number;
  /** Pull requests those analyses are worth, for the pricing page to quote. */
  prs: number;
  /** Paid runs one pull request may spend, however often it is pushed. */
  runsPerPr: number;
  /** Active CLI keys. The browser's own session token does not count (`routes/keys.ts`). */
  keys: number;
  /** Repositories the dashboard may be opened on. The rest are listed and locked. */
  repos: number;
  /** Whether credits can be bought at all: below the paid tier they cannot. */
  credits: boolean;
  /**
   * How far back hot spots and history may look. `free` sees the last day and
   * nothing longer; everything above it sees the whole window it asks for.
   */
  windowDays: number;
}

export const FREE_WINDOW_DAYS = 1;

export const PLANS: Record<Tier, Plan> = {
  free: { analyses: 5, prs: 10, runsPerPr: 1, keys: 1, repos: 1, credits: false, windowDays: FREE_WINDOW_DAYS },
  solo: { analyses: 27, prs: 50, runsPerPr: 3, keys: 1, repos: Infinity, credits: true, windowDays: Infinity },
  pro: { analyses: 58, prs: 100, runsPerPr: 5, keys: 1, repos: Infinity, credits: true, windowDays: Infinity },
  // Per seat: a workspace's allowance is this times the number of seats, and
  // the seats share it (`billing.ts:BillingAccount`). A `team` account without
  // a workspace is one person on a plan this size.
  team: { analyses: 45, prs: 80, runsPerPr: 5, keys: 20, repos: Infinity, credits: true, windowDays: Infinity },
};

/**
 * Tokens one analysis pays for. A run counts as one analysis per this many
 * tokens it spent, triage and every part of stage 2 together, so a long session
 * takes more of the plan the more of it there is to read.
 *
 * 150k is the run the plans were sized on: USD 0.186, the 90th percentile, is
 * about 150k input tokens at the deep model's $1.25 a million, so every run up
 * to that one still counts as one.
 *
 * ponytail: tokens rather than dollars, so a model missing from
 * `llm.ts:PRICE_PER_MTOK` still bills. A deep model priced far from $1.25 a
 * million needs this retuned, and the test fails until it is.
 */
export const TOKENS_PER_ANALYSIS = 150_000;

/**
 * What one written token weighs against one read: $4.25 a million against
 * $1.25 on the deep model.
 *
 * Counting what the model wrote is what puts a ceiling on an analysis. Counted
 * by input alone, a short session whose answer ran long cost whatever the
 * answer did — up to the output cap on two calls — for the price of one; with
 * the answer weighed in, no analysis costs the models more than 150k input
 * tokens do, USD 0.1875, however the tokens split. An ordinary run (about 100k
 * in and 9k out) still counts as one.
 */
export const OUTPUT_TOKEN_WEIGHT = 4.25 / 1.25;

/** How many analyses a run that read `tokensIn` and wrote `tokensOut` counts as. */
export function analysesFor(tokensIn: number, tokensOut = 0): number {
  // Rounded before dividing: 3.4 is not exact in binary, and a run that lands
  // on the boundary must not tip into a second analysis by a rounding error.
  const weighted = Math.round(tokensIn + tokensOut * OUTPUT_TOKEN_WEIGHT);
  return Math.max(1, Math.ceil(weighted / TOKENS_PER_ANALYSIS));
}

/**
 * Most parts a payer with `budget` analyses left can be read in, each taken at
 * `partTokens`, its ceiling. Never fewer than one: the gate already let the run
 * through, and one request is what a run always got.
 */
export function affordableParts(budget: number, partTokens: number, maxParts: number): number {
  return Math.max(1, Math.min(maxParts, Math.floor(budget / analysesFor(partTokens))));
}

/**
 * What one credit sells for.
 *
 * Priced so that no credit can lose money, not so that the average one makes
 * some. The most an analysis can cost the models is USD 0.1875
 * (`OUTPUT_TOKEN_WEIGHT`); a buyer who arrived on a link hands a tenth of what
 * they pay to whoever invited them, as more credits; and the last run before a
 * balance hits zero can overdraw it by three (`queue.ts`). Ten credits bought at
 * 50 cents is $4.90 after the fee against at most fourteen analyses' worth of
 * models, $2.63. The referral share is paid in these credits too, so the price
 * also sets what a subscription gives away: `account.test.ts` holds that the
 * worst month of every plan, share and overdraft included, still earns.
 *
 * It is here rather than in `billing.ts` because it is a number, not a row, and
 * because the referral share below is computed from it.
 */
export const CREDIT_PRICE_USD = 0.5;

/**
 * What an account earns on everything the accounts it invited ever pay —
 * subscriptions and credit purchases alike, for as long as they keep paying.
 */
export const REFERRAL_SHARE = 0.1;

/**
 * That share of one payment, in credits.
 *
 * Paid in analyses rather than dollars because there is nowhere to pay dollars
 * to: no provider, no payout rail, and an owed balance nobody can withdraw is a
 * number on a screen and nothing else. Credits are spendable the moment they
 * land, and they are the unit the rest of this screen is already in.
 *
 * Rounded down, so a payment under five dollars pays nothing. Rounding to the
 * nearest paid a credit and a half as two — a third more than the share — and
 * the credit price above is sized on the share being a tenth at most.
 */
export function referralShareCredits(amountUsd: number): number {
  if (!Number.isFinite(amountUsd) || amountUsd <= 0) return 0;
  // The epsilon is for binary fractions: $15 is 1.5000000000000002 dollars of
  // share, and a share that lands exactly on a credit must not lose it.
  return Math.floor((amountUsd * REFERRAL_SHARE) / CREDIT_PRICE_USD + 1e-9);
}

/** A plan somebody can pay for. Free is not sold. */
export type PaidTier = Exclude<Tier, "free">;

/**
 * USD a month, per seat on Team: the prices on `/pricing`
 * (`components/landing/pricing.tsx`), which is where the sizing of `PLANS` came
 * from, and the only prices a checkout will ask for.
 */
export const PLAN_PRICE_USD: Record<PaidTier, number> = { solo: 12, pro: 24, team: 18 };

/** A year is paid at eleven months' price. */
export const YEARLY_MONTHS = 11;

/**
 * How long a paid term runs. Thirty days rather than a calendar month: a term
 * bought on the 31st would otherwise end on a date some months do not have.
 * The allowance still resets on the calendar month (`cycleWindow`).
 */
export const TERM_DAYS = { month: 30, year: 365 } as const;
export type Term = keyof typeof TERM_DAYS;

/** Team is sold from two seats: one seat is Solo with more keys. */
export const TEAM_MIN_SEATS = 2;
/** ponytail: a ceiling on a number typed into a form, not a business rule. More is a message to us. */
export const TEAM_MAX_SEATS = 100;

/** The credit packs a checkout sells. */
export const CREDIT_PACKS = [10, 25, 50, 100] as const;

/**
 * One thing to pay for: a plan for a term, Team seats for a term, or a pack of
 * credits. `seats` is 1 and `credits` 0 wherever they do not apply, so the
 * shape is the same for all three and fits in a provider's metadata string.
 */
export interface Purchase {
  item: PaidTier | "credits";
  term: Term;
  seats: number;
  credits: number;
}

/**
 * A purchase as a browser or a payment provider sent it, checked. Anything this
 * does not recognise is `undefined`, never a guess: a guessed purchase is a
 * price nobody agreed to.
 */
export function parsePurchase(raw: unknown): Purchase | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const body = raw as Record<string, unknown>;
  const term: Term = body.term === "year" ? "year" : "month";
  if (body.term !== undefined && body.term !== "month" && body.term !== "year") return undefined;

  if (body.item === "credits") {
    const credits = Number(body.credits);
    if (!(CREDIT_PACKS as readonly number[]).includes(credits)) return undefined;
    return { item: "credits", term: "month", seats: 1, credits };
  }
  if (body.item === "team") {
    const seats = Number(body.seats);
    if (!Number.isInteger(seats) || seats < TEAM_MIN_SEATS || seats > TEAM_MAX_SEATS) return undefined;
    return { item: "team", term, seats, credits: 0 };
  }
  if (body.item === "solo" || body.item === "pro") {
    return { item: body.item, term, seats: 1, credits: 0 };
  }
  return undefined;
}

/** What a purchase costs, in USD, to the cent. */
export function purchasePrice(purchase: Purchase): number {
  const usd =
    purchase.item === "credits"
      ? purchase.credits * CREDIT_PRICE_USD
      : PLAN_PRICE_USD[purchase.item] *
        purchase.seats *
        (purchase.term === "year" ? YEARLY_MONTHS : 1);
  return Math.round(usd * 100) / 100;
}

/** What a purchase bought, for a reader of the payments ledger. */
export function purchaseNote(purchase: Purchase): string {
  if (purchase.item === "credits") return `${purchase.credits} credits`;
  const seats = purchase.item === "team" ? ` × ${purchase.seats} seats` : "";
  return `${purchase.item}${seats}, ${TERM_DAYS[purchase.term]} days`;
}

/**
 * How far back hot spots and history may look on this plan. The lock in the
 * period switcher (`hot-spots.tsx`) is a drawing: `?window=1m` by hand walks
 * straight past it, so the plan has to mean something here, where the rows are
 * actually read.
 *
 * One helper rather than a check per route: a second copy is a second place to
 * forget when a plan is added.
 */
export function windowDaysFor(tier: Tier, days: number): number {
  return Math.min(days, PLANS[tier].windowDays);
}

/**
 * Which repositories this plan may actually be shown. A free account gets one,
 * and every route has to agree on which — so it is picked by name and not by
 * how busy it is: activity moves between requests, and a scope that moved with
 * it would hand `/api/v1/prs` a different repository than the list the reader
 * is looking at.
 *
 * The rest are not hidden: `/api/v1/repos` still lists them, marked, because a
 * lock the reader cannot see is indistinguishable from lost data.
 */
export function visibleRepos(tier: Tier, repos: readonly string[]): string[] {
  const limit = PLANS[tier].repos;
  return limit === Infinity ? [...repos] : [...repos].sort().slice(0, limit);
}

/**
 * The cycle every counter on the account screen is measured against: the
 * calendar month, in UTC for the same reason `daysLeft` is computed here — a
 * month boundary read in two zones is two different months.
 *
 * `renewsAt` deliberately does not move this boundary: the cycle is the
 * calendar month whatever day a term was bought, as `/terms` says, and the term
 * itself is counted in days (`TERM_DAYS`). A cycle anchored to the term would
 * need the day it started, which no column holds; if that changes, this is the
 * single function that has to learn about it.
 */
export function cycleWindow(now: Date): { start: Date; end: Date } {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  return {
    start: new Date(Date.UTC(year, month, 1)),
    end: new Date(Date.UTC(year, month + 1, 1)),
  };
}

/** What is left of an allowance. Never negative: an overrun reads as zero left, not as a debt. */
export function remaining(limit: number, used: number): number {
  return Math.max(0, limit - used);
}
