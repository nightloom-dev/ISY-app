import assert from "node:assert/strict";
import { test } from "node:test";
import { prisma } from "../db.js";
import { prCounts } from "../routes/account.js";

// `prCounts` is two Prisma queries — a `groupBy` for the newest run of each pull
// request and a read of just those rows. Which rows the database hands back is
// the part worth checking, so this one hits a real database and skips when there
// is none (same shape as `matching.db.test.ts`).
const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

const REPO = "acme/account-db-test";
const OTHER = "acme/account-db-test-other";

test("counters see every run of the scope and count each finding once", {
  skip: !database,
}, async (t) => {
  const signals = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      severity: "medium",
      files: [`src/${index}.ts`],
    }));

  const analysis = (
    repoFullName: string,
    prNumber: number,
    createdAt: string,
    count: number,
    outcome = "published",
  ) =>
    prisma.analysis.create({
      data: {
        repoFullName,
        prNumber,
        prHeadSha: "0".repeat(40),
        sessionIds: [],
        stage: "deep",
        outcome,
        signals: signals(count),
        createdAt: new Date(createdAt),
      },
      select: { id: true },
    });

  const created = await Promise.all([
    // One pull request, three pushes: the same two findings each time.
    analysis(REPO, 1, "2026-09-09T10:00:00Z", 2),
    analysis(REPO, 1, "2026-09-10T10:00:00Z", 2),
    analysis(REPO, 1, "2026-09-11T10:00:00Z", 2),
    // A second pull request, and a failed run that stands for nothing.
    analysis(REPO, 2, "2026-09-11T11:00:00Z", 5),
    analysis(REPO, 3, "2026-09-11T11:30:00Z", 9, "error"),
    // Another repository, outside the scope asked for below.
    analysis(OTHER, 1, "2026-09-11T12:00:00Z", 4),
  ]);
  t.after(() =>
    prisma.analysis.deleteMany({ where: { id: { in: created.map((row) => row.id) } } }),
  );

  assert.deepEqual(await prCounts([REPO]), { prs: 2, findings: 7 });
  // The scope is the whole filter: a repository the caller did not ask for
  // contributes neither a pull request nor a finding.
  assert.deepEqual(await prCounts([REPO, OTHER]), { prs: 3, findings: 11 });
  // `since` is what makes this the cycle counter: the pull request whose only
  // runs are older drops out entirely, and the one that was pushed again inside
  // the window keeps the findings of its newest run.
  assert.deepEqual(await prCounts([REPO], new Date("2026-09-11T00:00:00Z")), {
    prs: 2,
    findings: 7,
  });
  assert.deepEqual(await prCounts([REPO], new Date("2026-09-11T10:30:00Z")), {
    prs: 1,
    findings: 5,
  });
});

test("an account with no repositories answers zeroes without a query", {
  skip: !database,
}, async () => {
  assert.deepEqual(await prCounts([]), { prs: 0, findings: 0 });
});
