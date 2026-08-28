import assert from "node:assert/strict";
import { test } from "node:test";
import { isLockfile, omitReason, prepareDiff } from "../noise.js";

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
  const stripped = prepareDiff(DIFF);

  assert.ok(stripped.includes("+export const rate = 0.25;"), "the code hunk survives");
  assert.ok(!stripped.includes("sha512-new"), "the lock body is gone");
  assert.ok(
    stripped.includes("diff --git a/package-lock.json b/package-lock.json"),
    "the header stays: that the lock moved is the part that matters",
  );
  assert.ok(stripped.includes("…[dependency lock file, +2 −1, body omitted]"));
});

test("a diff of nothing but code comes back byte for byte", () => {
  const code = DIFF.slice(0, DIFF.indexOf("diff --git a/package-lock.json"));
  assert.equal(prepareDiff(code), code);
});

test("images, bundles and build output are noise; source that resembles them is not", () => {
  assert.equal(omitReason("docs/screenshot.png"), "asset");
  assert.equal(omitReason("assets/logo.SVG"), "asset");
  assert.equal(omitReason("fonts/Inter.woff2"), "asset");
  assert.equal(omitReason("web/static/app.min.js"), "generated");
  assert.equal(omitReason("web/static/app.js.map"), "generated");
  assert.equal(omitReason("src/__snapshots__/list.test.tsx.snap"), "generated");
  assert.equal(omitReason("dist/index.js"), "generated");
  assert.equal(omitReason("api/user.pb.go"), "generated");
  assert.equal(omitReason("backend/server/package-lock.json"), "lockfile");

  assert.equal(omitReason("src/image.ts"), undefined);
  assert.equal(omitReason("src/dist-writer/main.rs"), undefined);
  // The directory rule reads directories only: a file named `build` is source.
  assert.equal(omitReason("scripts/build"), undefined);
});

test("noise sinks to the end so the budget cuts it first", () => {
  const diff = [
    "diff --git a/assets/hero.png b/assets/hero.png",
    "Binary files a/assets/hero.png and b/assets/hero.png differ",
    "diff --git a/src/rate.ts b/src/rate.ts",
    "@@ -1 +1 @@",
    "-export const rate = 0.2;",
    "+export const rate = 0.25;",
    "",
  ].join("\n");

  const prepared = prepareDiff(diff);
  assert.ok(
    prepared.indexOf("src/rate.ts") < prepared.indexOf("assets/hero.png"),
    "GitHub orders by path; code has to come first or truncation eats it",
  );
  assert.match(prepared, /…\[binary or media file, \+0 −0, body omitted\]/);
});
