import assert from "node:assert/strict";
import { test } from "node:test";
import { isFinalAttempt, retryDelayMs } from "../queue.js";

test("retryDelayMs walks the 1/5/25 minute backoff, then gives up", () => {
  assert.equal(retryDelayMs(1), 60_000);
  assert.equal(retryDelayMs(2), 5 * 60_000);
  assert.equal(retryDelayMs(3), 25 * 60_000);
  assert.equal(retryDelayMs(4), undefined);
});

test("a gateway refusing the account ends the job on the first attempt", () => {
  const refused = Object.assign(new Error("llm request failed: 402 out of credits"), {
    status: 402,
  });
  assert.equal(isFinalAttempt(refused, 1), true);

  // Everything else still walks the backoff to the end.
  assert.equal(isFinalAttempt(new Error("socket hang up"), 1), false);
  assert.equal(isFinalAttempt(new Error("socket hang up"), 4), true);
});
