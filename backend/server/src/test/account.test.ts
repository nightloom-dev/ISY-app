import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_OUTPUT_TOKENS, costUsd } from "../llm.js";
import {
  CREDIT_PACKS,
  CREDIT_PRICE_USD,
  OUTPUT_TOKEN_WEIGHT,
  PLANS,
  PLAN_PRICE_USD,
  TEAM_MIN_SEATS,
  TOKENS_PER_ANALYSIS,
  affordableParts,
  analysesFor,
  avatarUrl,
  countFindings,
  cycleWindow,
  daysLeft,
  numericCost,
  parsePurchase,
  parseTier,
  purchaseNote,
  purchasePrice,
  referralShareCredits,
  remaining,
  spendSince,
  spendSummary,
  windowDaysFor,
} from "../account.js";
import type { RunSignals, SpendRow } from "../account.js";

const NOW = new Date("2026-09-11T12:00:00.000Z");

function run(overrides: Partial<RunSignals> = {}): RunSignals {
  return {
    repoFullName: "acme/api",
    prNumber: 42,
    createdAt: NOW,
    signals: [],
    ...overrides,
  };
}

function signals(count: number): unknown[] {
  return Array.from({ length: count }, (_, index) => ({
    severity: "medium",
    files: [`src/${index}.ts`],
  }));
}

function spend(overrides: Partial<SpendRow> = {}): SpendRow {
  return {
    outcome: "published",
    costUsd: null,
    tokensIn: null,
    tokensOut: null,
    durationMs: null,
    ...overrides,
  };
}

test("daysLeft says nothing when there is no renewal date", () => {
  assert.equal(daysLeft(null, NOW), null);
  assert.equal(daysLeft(undefined, NOW), null);
});

test("a renewal date in the past is zero days left, never a negative number", () => {
  assert.equal(daysLeft(new Date("2026-09-10T12:00:00.000Z"), NOW), 0);
  assert.equal(daysLeft(NOW, NOW), 0);
});

test("part of a day still counts as a day", () => {
  // The boundary the screen is read at: six hours before renewal is "in 1 day",
  // and exactly 24 hours is one day rather than two.
  assert.equal(daysLeft(new Date("2026-09-11T18:00:00.000Z"), NOW), 1);
  assert.equal(daysLeft(new Date("2026-09-12T12:00:00.000Z"), NOW), 1);
  assert.equal(daysLeft(new Date("2026-09-12T12:00:00.001Z"), NOW), 2);
});

test("findings are counted once per pull request, not once per run", () => {
  // The same three signals survive three pushes. Summing the rows would say 9.
  const rows = [
    run({ createdAt: new Date("2026-09-09T10:00:00Z"), signals: signals(3) }),
    run({ createdAt: new Date("2026-09-10T10:00:00Z"), signals: signals(3) }),
    run({ createdAt: new Date("2026-09-11T10:00:00Z"), signals: signals(3) }),
  ];
  assert.equal(countFindings(rows), 3);
});

test("the newest run of a pull request wins whatever order the rows arrive in", () => {
  const rows = [
    run({ createdAt: new Date("2026-09-11T10:00:00Z"), signals: signals(1) }),
    run({ createdAt: new Date("2026-09-09T10:00:00Z"), signals: signals(7) }),
  ];
  assert.equal(countFindings(rows), 1);
  assert.equal(countFindings([...rows].reverse()), 1);
});

test("pull requests are counted apart, including across repositories", () => {
  const rows = [
    run({ prNumber: 1, signals: signals(2) }),
    run({ prNumber: 2, signals: signals(3) }),
    run({ repoFullName: "acme/web", prNumber: 1, signals: signals(4) }),
  ];
  assert.equal(countFindings(rows), 9);
});

test("a run whose signals are not an array counts as nothing", () => {
  assert.equal(countFindings([run({ signals: null })]), 0);
  assert.equal(countFindings([run({ signals: { broken: true } })]), 0);
});

test("an account with nothing to count answers zeroes instead of falling over", () => {
  assert.equal(countFindings([]), 0);
  assert.deepEqual(spendSummary([]), {
    weeks: 12,
    runs: 0,
    reused: 0,
    paid: 0,
    costUsd: 0,
    tokensIn: 0,
    tokensOut: 0,
    medianDurationMs: null,
  });
});

test("spend separates the runs that cost money from the ones that were reused", () => {
  const summary = spendSummary([
    spend({ outcome: "reused" }),
    spend({ outcome: "reused" }),
    // Stage 0 found no candidates: a real run, at no cost.
    spend({ outcome: "silent", costUsd: 0, tokensIn: 0, tokensOut: 0, durationMs: 40 }),
    spend({ outcome: "published", costUsd: "0.0125", tokensIn: 900, tokensOut: 120, durationMs: 1000 }),
    spend({ outcome: "published", costUsd: 0.5, tokensIn: 100, tokensOut: 10, durationMs: 3000 }),
  ]);

  assert.equal(summary.runs, 5);
  assert.equal(summary.reused, 2);
  assert.equal(summary.paid, 2);
  assert.equal(summary.costUsd, 0.5125);
  assert.equal(summary.tokensIn, 1000);
  assert.equal(summary.tokensOut, 130);
  assert.equal(summary.medianDurationMs, 1000);
});

test("the median duration skips runs that recorded none", () => {
  assert.equal(spendSummary([spend(), spend()]).medianDurationMs, null);
  // Even count: the middle pair, averaged.
  const summary = spendSummary([
    spend({ durationMs: 100 }),
    spend({ durationMs: 300 }),
    spend({ durationMs: 500 }),
    spend({ durationMs: 900 }),
  ]);
  assert.equal(summary.medianDurationMs, 400);
});

test("a Decimal never reaches the wire as an object", () => {
  // What Prisma hands back for `Decimal?`: an object that only prints itself.
  assert.equal(numericCost({ toString: () => "1.4212" }), 1.4212);
  assert.equal(numericCost(null), 0);
  assert.equal(numericCost({ toString: () => "not a number" }), 0);
});

test("the spend window is the one it says it is", () => {
  assert.equal(spendSince(NOW).toISOString(), "2026-06-19T12:00:00.000Z");
  assert.equal(spendSince(NOW, 1).toISOString(), "2026-09-04T12:00:00.000Z");
});

test("free clamps the hot spots window to a day, a paid plan does not", () => {
  assert.equal(windowDaysFor("free", 30), 1);
  assert.equal(windowDaysFor("free", 7), 1);
  // Shorter than the cap is left alone: the clamp is a ceiling, not a value.
  assert.equal(windowDaysFor("free", 0.25), 0.25);
  assert.equal(windowDaysFor("free", 1), 1);
  for (const tier of ["solo", "pro", "team"] as const) {
    assert.equal(windowDaysFor(tier, 30), 30);
    assert.equal(windowDaysFor(tier, 0.25), 0.25);
  }
});

test("an unknown plan reads as free", () => {
  assert.equal(parseTier("solo"), "solo");
  assert.equal(parseTier("pro"), "pro");
  assert.equal(parseTier("team"), "team");
  assert.equal(parseTier("free"), "free");
  assert.equal(parseTier(null), "free");
  assert.equal(parseTier("enterprise-2027"), "free");
  // The expensive direction to be wrong in: a typo must not buy a plan.
  assert.equal(parseTier("Pro"), "free");
  assert.equal(parseTier(" pro"), "free");
});

test("every paid plan can pay for what it allows", () => {
  // The sizing rule the numbers came from: models may eat at most half of what
  // a plan brings in, at USD 0.186 a run (the measured 90th percentile) and a
  // 2% payment fee. The prices are the ones on `/pricing`. `free` is not in it — it earns nothing, so it is sized by what
  // it may cost instead.
  const price = PLAN_PRICE_USD;
  for (const [tier, monthly] of Object.entries(price)) {
    const plan = PLANS[tier as keyof typeof price];
    assert.ok(
      plan.analyses * 0.186 <= (monthly * 0.98) / 2 + 0.001,
      `${tier}: ${plan.analyses} analyses cost more than half its price`,
    );
  }

  // A year is bought at eleven months' price, and buys the same monthly
  // allowance (`account.ts:PLANS`). The half-of-revenue rule barely survives
  // the discount — 52% at the p90 cost — but the margin has to hold outright:
  // a subscriber who spends every analysis they are given may never cost more
  // than they pay.
  for (const [tier, monthly] of Object.entries(price)) {
    const plan = PLANS[tier as keyof typeof price];
    const yearly = ((monthly * 11) / 12) * 0.98;
    assert.ok(
      plan.analyses * 0.186 <= yearly + 0.001,
      `${tier}: a yearly subscriber can cost more than they pay`,
    );
  }

  // What one free account can cost if it uses everything it is given.
  assert.ok(PLANS.free.analyses * 0.186 <= 1);

  for (const [tier, plan] of Object.entries(PLANS)) {
    // One pull request may never spend a whole cycle on its own.
    assert.ok(plan.runsPerPr <= plan.analyses, `${tier}: one PR can exhaust the cycle`);
  }
});

test("a run counts one analysis per 150k tokens, and no analysis costs more than 150k input tokens do", () => {
  assert.equal(analysesFor(0), 1);
  assert.equal(analysesFor(TOKENS_PER_ANALYSIS), 1);
  assert.equal(analysesFor(TOKENS_PER_ANALYSIS + 1), 2);
  // An ordinary run is one analysis, whatever it wrote back.
  assert.equal(analysesFor(100_000, 9_000), 1);
  // A written token weighs what it costs: 50k in and 30k out is 152k.
  assert.equal(analysesFor(50_000, 30_000), 2);
  // On the boundary is not past it, though 3.4 is not exact in binary.
  assert.equal(analysesFor(TOKENS_PER_ANALYSIS - 34_000, 10_000), 1);

  // However the tokens split — a runaway answer on a short session, the
  // largest run there is — an analysis costs the models no more than a full
  // one of input.
  const ceiling = costUsd("meta/muse-spark-1.3", TOKENS_PER_ANALYSIS, 0);
  const runs = [
    [0, MAX_OUTPUT_TOKENS],
    [10_000, 2 * MAX_OUTPUT_TOKENS],
    [TOKENS_PER_ANALYSIS, MAX_OUTPUT_TOKENS],
    [1_590_000, 5 * MAX_OUTPUT_TOKENS],
    [TOKENS_PER_ANALYSIS - 1, 1],
  ];
  for (const [tokensIn, tokensOut] of runs) {
    const perAnalysis =
      costUsd("meta/muse-spark-1.3", tokensIn!, tokensOut!) / analysesFor(tokensIn!, tokensOut!);
    assert.ok(perAnalysis <= ceiling + 1e-6, `${tokensIn} in, ${tokensOut} out: ${perAnalysis} an analysis`);
  }

  // A full part, 384k tokens and the longest answer, is three analyses: eleven
  // buy three parts, two buy one request.
  const part = 384_000 + MAX_OUTPUT_TOKENS * OUTPUT_TOKEN_WEIGHT;
  assert.equal(analysesFor(part), 3);
  assert.equal(affordableParts(27, part, 4), 4);
  assert.equal(affordableParts(11, part, 4), 3);
  assert.equal(affordableParts(2, part, 4), 1);
});

test("no credit pack and no plan loses money in its worst month", () => {
  // Every analysis at its ceiling (above), the 2% fee, the referral share paid
  // out in credits, and the three analyses the last run before zero can
  // overdraw (`queue.ts`).
  const worst = costUsd("meta/muse-spark-1.3", TOKENS_PER_ANALYSIS, 0);
  const overdraft = 3;

  // Bought by somebody who arrived on a link, overdrew, and never came back.
  for (const pack of CREDIT_PACKS) {
    const paid = pack * CREDIT_PRICE_USD;
    const given = pack + referralShareCredits(paid) + overdraft;
    assert.ok(given * worst <= paid * 0.98, `a pack of ${pack} can cost more than it brings in`);
  }

  // Every plan on either term, with the share spread over the months it paid
  // for and an overdraft every month: the allowance resets, so a plan never
  // pays one back.
  for (const tier of ["solo", "pro", "team"] as const) {
    const seats = tier === "team" ? TEAM_MIN_SEATS : 1;
    for (const term of ["month", "year"] as const) {
      const months = term === "year" ? 12 : 1;
      const paid = purchasePrice({ item: tier, term, seats, credits: 0 });
      const earned = (paid * 0.98) / months;
      const given = PLANS[tier].analyses * seats + overdraft + referralShareCredits(paid) / months;
      assert.ok(given * worst <= earned, `${tier} ${term}: ${given * worst} against ${earned}`);
    }
  }
});

test("a purchase is priced by the server, and anything it does not recognise is refused", () => {
  assert.deepEqual(parsePurchase({ item: "pro", term: "year" }), {
    item: "pro",
    term: "year",
    seats: 1,
    credits: 0,
  });
  assert.equal(purchasePrice(parsePurchase({ item: "solo" })!), 12);
  assert.equal(purchasePrice(parsePurchase({ item: "pro", term: "year" })!), 264);
  assert.equal(purchasePrice(parsePurchase({ item: "team", term: "year", seats: 3 })!), 594);
  assert.equal(purchasePrice(parsePurchase({ item: "credits", credits: 25 })!), 12.5);
  // Money is never a parameter: whatever the body says about it is not read.
  assert.equal(purchasePrice(parsePurchase({ item: "solo", amount: 1 })!), 12);
  assert.equal(purchaseNote(parsePurchase({ item: "team", seats: 2 })!), "team × 2 seats, 30 days");

  const refused = [
    undefined,
    null,
    {},
    { item: "free" },
    { item: "team" },
    { item: "team", seats: 1 },
    { item: "team", seats: 2.5 },
    { item: "team", seats: 101 },
    { item: "credits", credits: 7 },
    { item: "solo", term: "week" },
  ];
  for (const body of refused) assert.equal(parsePurchase(body), undefined, JSON.stringify(body));
});

test("the avatar is addressed by id, so a rename does not break it", () => {
  assert.equal(avatarUrl(583231), "https://avatars.githubusercontent.com/u/583231?v=4");
});

test("the cycle is the calendar month the moment falls in, in UTC", () => {
  const cycle = cycleWindow(NOW);
  assert.equal(cycle.start.toISOString(), "2026-09-01T00:00:00.000Z");
  assert.equal(cycle.end.toISOString(), "2026-10-01T00:00:00.000Z");
});

test("December rolls into the next year rather than into month 12", () => {
  const cycle = cycleWindow(new Date("2026-12-31T23:59:59.999Z"));
  assert.equal(cycle.start.toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(cycle.end.toISOString(), "2027-01-01T00:00:00.000Z");
});

test("the first instant of a month belongs to that month, not the one before", () => {
  const cycle = cycleWindow(new Date("2026-09-01T00:00:00.000Z"));
  assert.equal(cycle.start.toISOString(), "2026-09-01T00:00:00.000Z");
  // `daysLeft` counts part of a day as a day, so a whole September is 30.
  assert.equal(daysLeft(cycle.end, new Date("2026-09-01T00:00:00.000Z")), 30);
});

test("an overrun allowance has nothing left, never a negative remainder", () => {
  assert.equal(remaining(PLANS.free.analyses, 0), PLANS.free.analyses);
  assert.equal(remaining(25, 24), 1);
  assert.equal(remaining(25, 25), 0);
  assert.equal(remaining(25, 90), 0);
});
