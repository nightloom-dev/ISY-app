import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_PR_TITLE, uiPrTitle } from "../serialize.js";

test("a pull request with no title gets words, not its own number", () => {
  assert.equal(uiPrTitle("Rate limiter"), "Rate limiter");

  // Both spellings of "no title" reach the same label. The webhook writes `""`
  // when the payload carried none and the queue turns that into null, so a row
  // can hold either, and the two used to render differently.
  assert.equal(uiPrTitle(null), NO_PR_TITLE);
  assert.equal(uiPrTitle(""), NO_PR_TITLE);
  assert.equal(uiPrTitle(undefined), NO_PR_TITLE);
});
