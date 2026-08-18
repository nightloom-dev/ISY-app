import assert from "node:assert/strict";
import { test } from "node:test";
import { MARKER, renderEmptyReport, renderReport } from "../report.js";
import type { Signal } from "../stage2.js";

const BASE_URL = process.env.PUBLIC_BASE_URL;

function signal(overrides: Partial<Signal> = {}): Signal {
  return {
    category: "test_modified_to_pass",
    severity: "high",
    confidence: 0.86,
    title: "Assertion removed from payment rounding test",
    body: "The agent removed the assertion on the cents remainder instead of fixing it.",
    files: ["tests/payments/test_rounding.py"],
    diffLine: 42,
    anchor: { sessionId: "s1", uuid: "u1", kind: "tool_use" },
    survivedToDiff: true,
    ...overrides,
  };
}

function render(signals: Signal[], sessionCount = 2, baseUrl?: string): string {
  if (baseUrl === undefined) delete process.env.PUBLIC_BASE_URL;
  else process.env.PUBLIC_BASE_URL = baseUrl;
  try {
    return renderReport({ signals, sessionCount, analysisId: "clxyz123" });
  } finally {
    if (BASE_URL === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = BASE_URL;
  }
}

test("a report carries a section per signal and the sticky marker", () => {
  const body = render([
    signal(),
    signal({ category: "external_dependency", files: ["decimal.js"] }),
  ]);

  assert.match(body, /^### 🔍 ISY — agent session notes\n/);
  assert.match(body, /\*\*Test weakened to pass\*\* · `tests\/payments\/test_rounding\.py`/);
  assert.match(body, /\*\*New dependency\*\* · `decimal\.js`/);
  assert.ok(body.endsWith(MARKER));
});

test("categories reach the reviewer by name, never as machine keys", () => {
  const body = render([
    signal({ category: "abandoned_approach" }),
    signal({ category: "unverified_assumption" }),
    signal({ category: "known_gap", anchor: null, files: [] }),
  ]);

  for (const key of ["abandoned_approach", "unverified_assumption", "known_gap"]) {
    assert.ok(!body.includes(key), `machine key leaked into the comment: ${key}`);
  }
  // A signal with no file keeps its heading rather than printing empty backticks.
  assert.match(body, /\*\*Known gap\*\*\n/);
});

test("the footer counts sessions and links the report when a base URL is set", () => {
  const linked = render([signal()], 2, "https://isy.dev/");
  assert.match(linked, /2 sessions analysed · \[full report\]\(https:\/\/isy\.dev\/r\/clxyz123\)/);

  const one = render([signal()], 1, "https://isy.dev");
  assert.match(one, /1 session analysed · /);
});

test("without a base URL the footer drops the link instead of breaking it", () => {
  const body = render([signal()]);

  assert.match(body, /---\n2 sessions analysed\n<!-- isy:report:v1 -->$/);
  assert.ok(!body.includes("full report"));
});

test("the empty report replaces the findings and keeps the marker", () => {
  const body = renderEmptyReport();

  assert.match(body, /No signals in the latest revision\./);
  assert.match(body, /\n---\n<!-- isy:report:v1 -->$/);
});
