import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_PR_TITLE, uiModel, uiPrTitle } from "../serialize.js";

test("a pull request with no title gets words, not its own number", () => {
  assert.equal(uiPrTitle("Rate limiter"), "Rate limiter");

  // Both spellings of "no title" reach the same label. The webhook writes `""`
  // when the payload carried none and the queue turns that into null, so a row
  // can hold either, and the two used to render differently.
  assert.equal(uiPrTitle(null), NO_PR_TITLE);
  assert.equal(uiPrTitle(""), NO_PR_TITLE);
  assert.equal(uiPrTitle(undefined), NO_PR_TITLE);
});

test("a model is named the way its maker names it, not by its API id", () => {
  assert.equal(uiModel("claude-opus-5-5"), "Opus 5.5");
  assert.equal(uiModel("claude-fable-5-1"), "Fable 5.1");
  assert.equal(uiModel("claude-haiku-4-5-20251001"), "Haiku 4.5");
  assert.equal(uiModel("claude-sonnet-4-20250514"), "Sonnet 4");
  assert.equal(uiModel("claude-3-5-sonnet-20241022"), "Sonnet 3.5");
  assert.equal(uiModel("claude-opus-4-6[1m]"), "Opus 4.6 (1M)");

  // Kimi's names as Moonshot's own model catalog gives them.
  assert.equal(uiModel("kimi-k2.5"), "Kimi K2.5");
  assert.equal(uiModel("kimi-k2.7-code-highspeed"), "Kimi K2.7 Code HighSpeed");
  assert.equal(uiModel("kimi-k2-thinking-turbo"), "Kimi K2 Thinking Turbo");
  // A dated K2 is a release of its own, not a snapshot of one model.
  assert.equal(uiModel("kimi-k2-0905-preview"), "Kimi K2 0905 Preview");
  // The same version, the way gateways spell it.
  assert.equal(uiModel("kimi-k2-7-code"), "Kimi K2.7 Code");
  assert.equal(uiModel("kimi-k2p6"), "Kimi K2.6");
  assert.equal(uiModel("moonshotai/Kimi-K2.6"), "Kimi K2.6");
  assert.equal(uiModel("kimi-k2.5:thinking"), "Kimi K2.5 Thinking");
  // Kimi Code's own plan.
  assert.equal(uiModel("k3"), "Kimi K3");
  assert.equal(uiModel("k3-256k"), "Kimi K3-256K");
  assert.equal(uiModel("kimi-for-coding"), "Kimi For Coding");
  // Not Kimi, or not a shape this table knows: left as it is.
  assert.equal(uiModel("k2-think"), "k2-think");
  assert.equal(uiModel("kimi-k2.6@eu"), "kimi-k2.6@eu");

  // Anything newer than this table keeps its own name rather than losing it.
  assert.equal(uiModel("gpt-5.3-codex"), "gpt-5.3-codex");
  assert.equal(uiModel("claude-nova-1"), "claude-nova-1");
});
