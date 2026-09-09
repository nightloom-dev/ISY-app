import assert from "node:assert/strict";
import { test } from "node:test";
import { changedPaths, changedSymbols, pathsRead, selectSites, wasRead } from "../context.js";
import type { ContextSite } from "../context.js";

const DIFF = `diff --git a/src/pay.ts b/src/pay.ts
index 1111111..2222222 100644
--- a/src/pay.ts
+++ b/src/pay.ts
@@ -3,7 +3,7 @@ import { round } from "./money.js";
-export function chargeCustomer(amount: number): Receipt {
+export function chargeCustomer(amount: number, currency: string): Receipt {
   return { amount };
 }
-export function refundOrder(id: string): void {}
+export const settlementWindow = 30;
`;

test("a declaration changed on both sides of the diff is looked up first", () => {
  const symbols = changedSymbols(DIFF);

  // chargeCustomer moved under its callers; refundOrder is gone; settlementWindow
  // is new and has nobody calling it yet.
  assert.deepEqual(symbols, ["chargeCustomer", "refundOrder", "settlementWindow"]);
});

test("names too common to search are left out", () => {
  const symbols = changedSymbols(`diff --git a/a.ts b/a.ts
+export function handler(): void {}
+export function run(): void {}
+export const config = 1;
+export function reconcileLedger(): void {}
`);

  // A search for "handler" or "config" answers with the whole repository, and
  // "run" is below the length where a match means anything.
  assert.deepEqual(symbols, ["reconcileLedger"]);
});

test("the diff's own file headers are not read as declarations", () => {
  assert.deepEqual(changedSymbols("--- a/src/functionRegistry.ts\n+++ b/src/functionRegistry.ts\n"), []);
  assert.deepEqual([...changedPaths(DIFF)], ["src/pay.ts"]);
});

test("a file the agent read is the same file the search names", () => {
  const read = pathsRead([
    { filesRead: new Set(["/home/dev/work/repo/src/billing/invoice.ts"]) },
    { filesRead: new Set(["src/queue.ts"]) },
  ] as never);

  // The transcript holds absolute paths from another machine; the search answers
  // in repository-relative ones.
  assert.equal(wasRead(read, "src/billing/invoice.ts"), true);
  assert.equal(wasRead(read, "./src/queue.ts"), true);
  assert.equal(wasRead(read, "src/billing/invoice.test.ts"), false);
});

/** A use of `chargeCustomer` in a file the caller can vary. */
function site(path: string, symbol = "chargeCustomer"): ContextSite {
  return { symbol, path, fragment: `  const receipt = ${symbol}(total);` };
}

test("what the model already has is not sent to it again", () => {
  const kept = selectSites(
    [site("src/pay.ts"), site("src/read-by-agent.ts"), site("src/never-opened.ts")],
    new Set(["/home/dev/repo/src/read-by-agent.ts"]),
    new Set(["src/pay.ts"]),
  );

  // The diff carries the first, the transcript carries the second. Only the
  // third is a caller nobody checked, which is the whole point of the block.
  assert.deepEqual(
    kept.map((entry) => entry.path),
    ["src/never-opened.ts"],
  );
});

test("a symbol named in the documentation is not a place that uses it", () => {
  const kept = selectSites(
    [
      site("AGENTS.md"),
      site("docs/architecture.rst"),
      site("notes.txt"),
      site("package-lock.json"),
      site("node_modules/pay/index.js"),
      site("src/never-opened.ts"),
    ],
    new Set(),
    new Set(),
  );

  // The search indexes the whole branch, so prose that mentions the symbol comes
  // back shaped like a caller. Nothing here can call anything; the last one can.
  assert.deepEqual(
    kept.map((entry) => entry.path),
    ["src/never-opened.ts"],
  );
});

test("one symbol cannot spend the whole block", () => {
  const many = Array.from({ length: 10 }, (_, index) => site(`src/caller-${index}.ts`));
  const kept = selectSites(many, new Set(), new Set());

  assert.equal(kept.length, 3);
});

test("the block stops at its budget instead of growing with the repository", () => {
  const fat = Array.from({ length: 40 }, (_, index) => ({
    symbol: `symbolNumber${index}`,
    path: `src/caller-${index}.ts`,
    fragment: "x".repeat(500),
  }));

  const kept = selectSites(fat, new Set(), new Set(), 1_200);
  const chars = kept.reduce((sum, entry) => sum + entry.fragment.length, 0);

  assert.ok(chars <= 1_200);
  assert.equal(kept.length, 2);
});

test("a repeated hit in one file counts once", () => {
  const kept = selectSites([site("src/a.ts"), site("src/a.ts")], new Set(), new Set());

  assert.equal(kept.length, 1);
});
