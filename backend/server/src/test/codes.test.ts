import assert from "node:assert/strict";
import { test } from "node:test";
import { CREDIT_PRICE_USD, REFERRAL_SHARE, effectiveTier, referralShareCredits } from "../account.js";
import { generateCode, normalizeCode, redeemVerdict } from "../codes.js";
import type { RedeemableCode } from "../codes.js";

const NOW = new Date("2026-09-14T12:00:00Z");
const day = (offset: number) => new Date(NOW.getTime() + offset * 24 * 60 * 60 * 1000);

const code = (over: Partial<RedeemableCode> = {}): RedeemableCode => ({
  id: "code-1",
  createdById: "owner",
  revokedAt: null,
  expiresAt: null,
  maxRedemptions: null,
  ...over,
});

test("a generated code is long enough and holds nothing that can be misread", () => {
  for (let i = 0; i < 200; i += 1) {
    // No I, L, O or U: a code is read off a slide before it is typed.
    assert.match(generateCode(), /^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{10}$/);
  }
});

test("a typed code is the same code however it was typed", () => {
  assert.equal(normalizeCode(" habr50 "), "HABR50");
  assert.equal(normalizeCode("LAUNCH-2026"), "LAUNCH-2026");
  // Nothing that could be a path, a wildcard or a second query parameter.
  assert.equal(normalizeCode("ab"), undefined);
  assert.equal(normalizeCode("-LEADING"), undefined);
  assert.equal(normalizeCode("HABR 50"), undefined);
  assert.equal(normalizeCode("HABR/50"), undefined);
  assert.equal(normalizeCode("X".repeat(33)), undefined);
  assert.equal(normalizeCode(undefined), undefined);
  assert.equal(normalizeCode(["HABR50"]), undefined);
});

test("a code is refused for one reason at a time, in the order a reader wants it", () => {
  assert.equal(redeemVerdict(null, "u1", 0, false, NOW), "unknown");
  assert.equal(redeemVerdict(code({ revokedAt: day(-1) }), "u1", 0, false, NOW), "revoked");
  assert.equal(redeemVerdict(code({ expiresAt: day(-1) }), "u1", 0, false, NOW), "expired");
  assert.equal(redeemVerdict(code({ expiresAt: day(1) }), "u1", 0, false, NOW), undefined);
  // Nobody redeems their own referral code, however many seats are left.
  assert.equal(redeemVerdict(code(), "owner", 0, false, NOW), "own");
  assert.equal(redeemVerdict(code(), "u1", 3, true, NOW), "already");
  assert.equal(redeemVerdict(code({ maxRedemptions: 3 }), "u1", 3, false, NOW), "exhausted");
  assert.equal(redeemVerdict(code({ maxRedemptions: 3 }), "u1", 2, false, NOW), undefined);
  // No ceiling is what a referral code has, and it does not become one.
  assert.equal(redeemVerdict(code(), "u1", 9999, false, NOW), undefined);
});

test("a granted plan stops meaning something the moment its term runs out", () => {
  assert.equal(effectiveTier("pro", day(1), NOW), "pro");
  assert.equal(effectiveTier("pro", day(-1), NOW), "free");
  // The boundary itself is over, not still running.
  assert.equal(effectiveTier("pro", NOW, NOW), "free");
  // No end date is a plan with no end — every account that had one before
  // codes existed.
  assert.equal(effectiveTier("pro", null, NOW), "pro");
  // And an expired date cannot promote a free account.
  assert.equal(effectiveTier("free", day(1), NOW), "free");
  assert.equal(effectiveTier("nonsense", day(1), NOW), "free");
});

test("a referral earns a tenth of what the invited account pays, in credits", () => {
  // The share is a tenth, and a credit sells for fifty cents: a $12 month is
  // $1.20, which is two analyses and a remainder nobody is paid.
  assert.equal(REFERRAL_SHARE, 0.1);
  assert.equal(referralShareCredits(12), 2);
  assert.equal(referralShareCredits(24), 4);
  // A year bought up front pays the share on the whole charge, once.
  assert.equal(referralShareCredits(132), 26);
  // Every payment, so a credit pack counts too.
  assert.equal(referralShareCredits(50), 10);
  // A share landing exactly on a credit keeps it, binary fractions notwithstanding.
  assert.equal(referralShareCredits(15), 3);

  // Rounded down, never up: a credit and a half is one, because the credit
  // price is sized on the share being a tenth at most.
  assert.equal(referralShareCredits(CREDIT_PRICE_USD * 15), 1);
  assert.equal(referralShareCredits(CREDIT_PRICE_USD * 10), 1);
  assert.equal(referralShareCredits(4.99), 0);
  // Nothing paid, nothing owed — and nothing negative, whatever arrives.
  assert.equal(referralShareCredits(0), 0);
  assert.equal(referralShareCredits(-50), 0);
  assert.equal(referralShareCredits(Number.NaN), 0);
});
