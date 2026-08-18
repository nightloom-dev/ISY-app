import assert from "node:assert/strict";
import { test } from "node:test";
import { applyGate, DEFAULT_THRESHOLDS } from "../gate.js";
import type { Signal } from "../stage2.js";

function signal(overrides: Partial<Signal> = {}): Signal {
  return {
    category: "test_modified_to_pass",
    severity: "high",
    confidence: 0.8,
    title: "Assertion removed from the rounding test",
    body: "The assertion on the cents remainder was dropped instead of fixing the calculation.",
    files: ["tests/payments/test_rounding.py"],
    diffLine: 42,
    anchor: { sessionId: "s1", uuid: "u1", kind: "tool_use" },
    survivedToDiff: true,
    ...overrides,
  };
}

test("a confident high-severity signal publishes", () => {
  const gate = applyGate([signal()]);

  assert.equal(gate.publish, true);
  assert.equal(gate.display.length, 1);
});

test("a medium signal publishes only with an anchor", () => {
  const anchored = applyGate([signal({ severity: "medium", confidence: 0.9 })]);
  const bare = applyGate([
    signal({ severity: "medium", confidence: 0.9, category: "known_gap", anchor: null }),
  ]);

  assert.equal(anchored.publish, true);
  assert.equal(bare.publish, false);
  // Held back from publication, but still shown once something else publishes.
  assert.equal(bare.display.length, 1);
});

test("a lone low-severity signal never earns a comment", () => {
  const gate = applyGate([signal({ severity: "low", confidence: 0.99 })]);

  assert.equal(gate.publish, false);
});

test("confidence below the publish threshold does not publish but is still shown", () => {
  const gate = applyGate([signal({ confidence: 0.55 })]);

  assert.equal(gate.publish, false);
  assert.equal(gate.display.length, 1);
});

test("confidence below the display threshold is dropped from the report", () => {
  const gate = applyGate([signal({ confidence: 0.4 })]);

  assert.equal(gate.display.length, 0);
  assert.equal(gate.kept.length, 1);
});

test("the report is ordered by severity then confidence and capped", () => {
  const many = [
    signal({ severity: "low", confidence: 0.9, title: "low one" }),
    signal({ severity: "high", confidence: 0.71, title: "high weaker" }),
    signal({ severity: "medium", confidence: 0.8, title: "medium one" }),
    signal({ severity: "high", confidence: 0.95, title: "high stronger" }),
    ...Array.from({ length: 8 }, (_, index) =>
      signal({ severity: "medium", confidence: 0.6, title: `filler ${index}` }),
    ),
  ];

  const gate = applyGate(many);

  assert.equal(gate.display.length, DEFAULT_THRESHOLDS.maxSignals);
  assert.deepEqual(
    gate.display.slice(0, 3).map((entry) => entry.title),
    ["high stronger", "high weaker", "medium one"],
  );
  // The low one loses its place to the mediums even at a higher confidence.
  assert.equal(gate.display.at(-1)?.severity, "medium");
});

test("an edit that never reached the diff loses a severity step", () => {
  const gate = applyGate([signal({ survivedToDiff: false })]);

  assert.equal(gate.kept[0]?.severity, "medium");
  // medium + anchor still publishes; the point is that high no longer applies.
  assert.equal(gate.publish, true);
  assert.equal(applyGate([signal({ survivedToDiff: false, anchor: null })]).publish, false);
});

test("an abandoned approach is not downgraded for missing from the diff", () => {
  const gate = applyGate([signal({ category: "abandoned_approach", survivedToDiff: false })]);

  assert.equal(gate.kept[0]?.severity, "high");
  assert.equal(gate.publish, true);
});

test("only known_gap may come without an anchor", () => {
  const gate = applyGate([
    signal({ anchor: null }),
    signal({ category: "known_gap", anchor: null, title: "no rollback path" }),
  ]);

  assert.equal(gate.kept.length, 1);
  assert.equal(gate.kept[0]?.category, "known_gap");
});

test("the same finding from two sessions collapses into the stronger copy", () => {
  const gate = applyGate([
    signal({ confidence: 0.72, anchor: { sessionId: "s1", uuid: "u1", kind: "tool_use" } }),
    signal({
      confidence: 0.91,
      title: "  ASSERTION removed from   the rounding test ",
      anchor: { sessionId: "s2", uuid: "u9", kind: "tool_use" },
    }),
  ]);

  assert.equal(gate.kept.length, 1);
  assert.equal(gate.kept[0]?.confidence, 0.91);
  assert.equal(gate.kept[0]?.anchor?.sessionId, "s2");
});

test("no signals means no publication", () => {
  const gate = applyGate([]);

  assert.deepEqual(gate, { publish: false, display: [], kept: [] });
});
