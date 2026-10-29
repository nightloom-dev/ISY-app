import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bearerToken,
  createExpiringMap,
  createRateLimiter,
  generateToken,
  hashToken,
  tokenPreview,
} from "../tokens.js";

test("generated tokens are prefixed, unique and hash deterministically", () => {
  const token = generateToken();
  assert.match(token, /^isy_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(token, generateToken());

  assert.equal(hashToken(token), hashToken(token));
  assert.match(hashToken(token), /^[a-f0-9]{64}$/);
  assert.notEqual(hashToken(token), hashToken(generateToken()));
});

test("a preview shows both ends of a token and none of the middle", () => {
  const token = generateToken();
  const preview = tokenPreview(token);

  assert.match(preview, /^isy_.{4}\u2026.{4}$/);
  assert.equal(preview.startsWith(token.slice(0, 8)), true);
  assert.equal(preview.endsWith(token.slice(-4)), true);
  // 8 of 47 characters either side: what is left cannot be used as a token.
  assert.equal(preview.length, 13);
  assert.notEqual(preview, tokenPreview(generateToken()));
});

test("bearerToken accepts only a well-formed Bearer header", () => {
  assert.equal(bearerToken("Bearer isy_abc"), "isy_abc");
  assert.equal(bearerToken("bearer   isy_abc  "), "isy_abc");
  assert.equal(bearerToken(undefined), undefined);
  assert.equal(bearerToken("isy_abc"), undefined);
  assert.equal(bearerToken("Basic isy_abc"), undefined);
  assert.equal(bearerToken("Bearer"), undefined);
  assert.equal(bearerToken("Bearer a b"), undefined);
});

test("rate limiter allows the configured 60 uploads per hour, then blocks", () => {
  const take = createRateLimiter(60, 60 * 60 * 1000);
  const start = 1_000_000;

  for (let i = 0; i < 60; i += 1) {
    assert.equal(take("token-a", start + i), true, `hit ${i + 1} should pass`);
  }
  assert.equal(take("token-a", start + 60), false);

  // Other tokens are counted separately.
  assert.equal(take("token-b", start + 60), true);
});

test("rate limiter frees a slot per expired hit, not the whole window at once", () => {
  const take = createRateLimiter(3, 1000);

  assert.deepEqual([take("t", 0), take("t", 1), take("t", 2)], [true, true, true]);
  assert.equal(take("t", 3), false);

  // Only the hit at t=0 has aged out of the window.
  assert.equal(take("t", 1001), true);
  assert.equal(take("t", 1002), true);
  assert.equal(take("t", 1003), true);
  assert.equal(take("t", 1004), false);
});

test("expiring map hands its value back once and forgets it after the ttl", () => {
  const states = createExpiringMap<string>(10_000);
  const start = 1_000_000;

  states.issue("state-1", "/pr/abc", start);
  assert.equal(states.consume("state-1", start + 1), "/pr/abc");
  assert.equal(states.consume("state-1", start + 2), undefined);

  states.issue("state-2", "/dashboard", start);
  assert.equal(states.consume("state-2", start + 10_001), undefined);

  assert.equal(states.consume("never-issued", start), undefined);

  // The CLI flow stores the empty string, which is not the same answer as
  // "no such state" — the callback tells the two apart.
  states.issue("state-3", "", start);
  assert.equal(states.consume("state-3", start + 1), "");
});

test("an expiring map drops its oldest key once full", () => {
  const states = createExpiringMap<string>(10_000, 2);
  states.issue("a", "1", 0);
  states.issue("b", "2", 0);
  states.issue("c", "3", 0);

  assert.equal(states.consume("a", 1), undefined);
  assert.equal(states.consume("b", 1), "2");
  assert.equal(states.consume("c", 1), "3");
});
