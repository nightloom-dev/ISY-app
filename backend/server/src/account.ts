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
 * Input tokens one analysis pays for. A run counts as one analysis per this many
 * tokens it sent to the models, triage and every part of stage 2 together, so a
 * long session takes more of the plan the more of it there is to read.
 *
 * 150k is the run the plans were sized on: USD 0.186, the 90th percentile, is
 * about 150k input tokens at the deep model's $1.25 a million, so every run up
 * to that one still counts as one. Past it, an analysis carries at most 150k
 * tokens in plus what the model wrote back — about USD 0.27 with a long answer,
 * against the USD 0.36 the cheapest plan (Team, yearly) brings in per analysis.
 * `account.test.ts` holds that line.
 *
 * ponytail: tokens rather than dollars, so a model missing from
 * `llm.ts:PRICE_PER_MTOK` still bills. A deep model priced far from $1.25 a
 * million needs this retuned, and the test fails until it is.
 */
export const TOKENS_PER_ANALYSIS = 150_000;

/** How many analyses a run that sent `tokensIn` tokens counts as. */
export function analysesFor(tokensIn: number): number {
  return Math.max(1, Math.ceil(tokensIn / TOKENS_PER_ANALYSIS));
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
 * The same sizing rule the table above is built on, read backwards: a plan may
 * spend at most half its price on models, and a paid run costs USD 0.186 at the
 * 90th percentile, so an analysis is sold at `2 * 0.186 / 0.98` — 38 cents,
 * rounded up to the 40 that credits are actually priced at. It is here rather
 * than in `billing.ts` because it is a number, not a row, and because the
 * referral share below is computed from it.
 */
export const CREDIT_PRICE_USD = 0.4;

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
 * Rounded to the nearest credit, so a payment under two dollars can round to
 * nothing. That is the honest shape of paying a percentage in a currency whose
 * smallest unit is forty cents.
 */
export function referralShareCredits(amountUsd: number): number {
  if (!Number.isFinite(amountUsd) || amountUsd <= 0) return 0;
  return Math.round((amountUsd * REFERRAL_SHARE) / CREDIT_PRICE_USD);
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
 * `renewsAt` deliberately does not move this boundary. Nothing writes that
 * column (`schema.prisma`), so a cycle anchored to it would be anchored to
 * nothing; when a provider starts writing it, this is the single function that
 * has to learn about it.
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
