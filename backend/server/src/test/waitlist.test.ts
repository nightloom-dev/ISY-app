import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePick } from "../waitlist.js";

test("the waitlist command acts on the ones named, the next N, or everyone", () => {
  assert.deepEqual(parsePick(["alice", "bob"]), { names: ["alice", "bob"] });
  assert.deepEqual(parsePick(["--next", "5"]), { next: 5 });
  assert.deepEqual(parsePick(["--all"]), { all: true });
  // A typo must not widen into "everyone".
  assert.equal(parsePick(["--next", "0"]), undefined);
  assert.equal(parsePick(["--next", "five"]), undefined);
  assert.equal(parsePick(["--next"]), undefined);
  assert.equal(parsePick([]), undefined);
});
