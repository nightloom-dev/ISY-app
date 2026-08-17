import assert from "node:assert/strict";
import { test } from "node:test";
import { retryDelayMs } from "../queue.js";

test("retryDelayMs walks the 1/5/25 minute backoff, then gives up", () => {
  assert.equal(retryDelayMs(1), 60_000);
  assert.equal(retryDelayMs(2), 5 * 60_000);
  assert.equal(retryDelayMs(3), 25 * 60_000);
  assert.equal(retryDelayMs(4), undefined);
});
