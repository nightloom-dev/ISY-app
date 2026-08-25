import assert from "node:assert/strict";
import { test } from "node:test";
import { isLockfile, stripLockfiles } from "../lockfiles.js";

test("lock files are recognised by name and by suffix, source files are not", () => {
  assert.ok(isLockfile("package-lock.json"));
  assert.ok(isLockfile("backend/server/pnpm-lock.yaml"));
  assert.ok(isLockfile("go.sum"));
  // Not on the list, caught by the suffix: this is the point of the catch-all.
  assert.ok(isLockfile("/repo/Cargo.lock"));
  assert.ok(isLockfile("ios/Podfile.lock"));

  assert.ok(!isLockfile("src/lock.ts"));
  assert.ok(!isLockfile("package.json"));
  assert.ok(!isLockfile("src/locks/manager.go"));
});

const DIFF = [
  "diff --git a/src/rate.ts b/src/rate.ts",
  "index 1111111..2222222 100644",
  "--- a/src/rate.ts",
  "+++ b/src/rate.ts",
  "@@ -1 +1 @@",
  "-export const rate = 0.2;",
  "+export const rate = 0.25;",
  "diff --git a/package-lock.json b/package-lock.json",
  "index 3333333..4444444 100644",
  "--- a/package-lock.json",
  "+++ b/package-lock.json",
  "@@ -1,2 +1,3 @@",
  '-      "integrity": "sha512-old"',
  '+      "integrity": "sha512-new"',
  '+      "resolved": "https://registry.example/x"',
  "",
].join("\n");

test("a lock file's diff body is replaced by one line, its header kept", () => {
  const stripped = stripLockfiles(DIFF);

  assert.ok(stripped.includes("+export const rate = 0.25;"), "the code hunk survives");
  assert.ok(!stripped.includes("sha512-new"), "the lock body is gone");
  assert.ok(
    stripped.includes("diff --git a/package-lock.json b/package-lock.json"),
    "the header stays: that the lock moved is the part that matters",
  );
  assert.ok(stripped.includes("…[dependency lock file, +2 −1, body omitted]"));
});

test("a diff without lock files comes back byte for byte", () => {
  const code = DIFF.slice(0, DIFF.indexOf("diff --git a/package-lock.json"));
  assert.equal(stripLockfiles(code), code);
});
