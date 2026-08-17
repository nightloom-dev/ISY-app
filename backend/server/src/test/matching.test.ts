import assert from "node:assert/strict";
import { test } from "node:test";

// Importing the module builds the Prisma client, which needs a URL to exist —
// none of these tests open a connection.
process.env.DATABASE_URL ??= "postgresql://postgres:postgres@localhost:5433/isy";
const { fallbackWindowStart, pickMatch } = await import("../matching.js");

function session(id: string): never {
  return { id } as never;
}

test("pickMatch prefers SHA matches and only then falls back to the branch", () => {
  const bySha = [session("sha-1")];
  const byBranch = [session("branch-1")];

  assert.deepEqual(pickMatch(bySha, byBranch), { sessions: bySha, matchedBy: "sha" });
  assert.deepEqual(pickMatch([], byBranch), { sessions: byBranch, matchedBy: "branch" });
  assert.deepEqual(pickMatch([], []), { sessions: [], matchedBy: "none" });
});

test("fallbackWindowStart opens the window 7 days before the pull request", () => {
  const prCreatedAt = new Date("2026-08-17T12:00:00Z");

  assert.equal(fallbackWindowStart(prCreatedAt).toISOString(), "2026-08-10T12:00:00.000Z");
});
