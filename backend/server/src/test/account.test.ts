import assert from "node:assert/strict";
import { test } from "node:test";
import { costUsd } from "../llm.js";
import {
  PLANS,
  TOKENS_PER_ANALYSIS,
  affordableParts,
  analysesFor,
  avatarUrl,
  countFindings,
  cycleWindow,
  daysLeft,
  numericCost,
  parseTier,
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
  const price = { solo: 12, pro: 24, team: 18 };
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

test("a run counts one analysis per 150k tokens, and no analysis costs more than it brings in", () => {
  assert.equal(analysesFor(0), 1);
  assert.equal(analysesFor(TOKENS_PER_ANALYSIS), 1);
  assert.equal(analysesFor(TOKENS_PER_ANALYSIS + 1), 2);

  // The worst analysis — every input token it pays for and a long answer — on
  // the yearly price, which brings in least per analysis.
  const worst = costUsd("meta/muse-spark-1.3", TOKENS_PER_ANALYSIS, 20_000);
  const price = { solo: 12, pro: 24, team: 18 };
  for (const [tier, monthly] of Object.entries(price)) {
    const plan = PLANS[tier as keyof typeof price];
    const perAnalysis = (((monthly * 11) / 12) * 0.98) / plan.analyses;
    assert.ok(worst <= perAnalysis, `${tier}: an analysis can cost more than it brings in`);
  }

  // A full part, 384k tokens, is three analyses: eleven buy three parts, two buy one request.
  assert.equal(affordableParts(27, 384_000, 4), 4);
  assert.equal(affordableParts(11, 384_000, 4), 3);
  assert.equal(affordableParts(2, 384_000, 4), 1);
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
