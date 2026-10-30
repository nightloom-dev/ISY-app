import assert from "node:assert/strict";
import { test } from "node:test";
import { prisma } from "../db.js";
import { matchSessions } from "../matching.js";

// Array overlap and the fallback window are Prisma queries, not logic we can
// unit-test — this one hits a real database and skips when there is none.
const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

const REPO = "acme/matching-db-test";
const BRANCH = "feat/check";
const PR_CREATED_AT = new Date("2026-08-17T12:00:00Z");
const sha = (char: string): string => char.repeat(40);

test("matchSessions falls back to the branch only when no SHA matches", {
  skip: !database,
}, async (t) => {
  const user = await prisma.user.upsert({
    where: { githubId: -1 },
    create: { githubId: -1, githubLogin: "matching-db-test" },
    update: {},
  });

  const seed = (claudeSessionId: string, overrides: Record<string, unknown>) =>
    prisma.session.create({
      data: {
        userId: user.id,
        claudeSessionId,
        contentHash: claudeSessionId,
        repoFullName: REPO,
        branch: BRANCH,
        headSha: sha("0"),
        recentShas: [],
        startedAt: PR_CREATED_AT,
        endedAt: PR_CREATED_AT,
        rawPath: "none",
        sizeBytes: 0,
        ...overrides,
      },
    });

  t.after(async () => {
    await prisma.session.deleteMany({ where: { repoFullName: REPO } });
    await prisma.user.delete({ where: { id: user.id } });
  });

  await prisma.session.deleteMany({ where: { repoFullName: REPO } });
  const byHead = await seed("head", { headSha: sha("a") });
  const byRecent = await seed("recent", { headSha: sha("b"), recentShas: [sha("c"), sha("d")] });
  const stale = await seed("stale", { endedAt: new Date("2026-01-01T00:00:00Z") });
  const inWindow = [byHead.id, byRecent.id].sort();

  // A commit list hitting one headSha and one recentShas entry.
  const bySha = await matchSessions({
    repoFullName: REPO,
    branch: BRANCH,
    prCreatedAt: PR_CREATED_AT,
    commitShas: [sha("a"), sha("d")],
  });
  assert.equal(bySha.matchedBy, "sha");
  assert.deepEqual(bySha.sessions.map((session) => session.id).sort(), inWindow);

  // The webhook spells the repository the way GitHub does, the session the way
  // its clone URL did.
  const otherCase = await matchSessions({
    repoFullName: REPO.toUpperCase(),
    branch: BRANCH,
    prCreatedAt: PR_CREATED_AT,
    commitShas: [sha("a"), sha("d")],
  });
  assert.deepEqual(otherCase.sessions.map((session) => session.id).sort(), inWindow);

  // Force-push: the recorded SHAs are gone, the branch still matches — except
  // for the session that ended before the 7 day window opened.
  const byBranch = await matchSessions({
    repoFullName: REPO,
    branch: BRANCH,
    prCreatedAt: PR_CREATED_AT,
    commitShas: [sha("f")],
  });
  assert.equal(byBranch.matchedBy, "branch");
  assert.deepEqual(byBranch.sessions.map((session) => session.id).sort(), inWindow);
  assert.ok(!byBranch.sessions.some((session) => session.id === stale.id));

  const nothing = await matchSessions({
    repoFullName: REPO,
    branch: "other",
    prCreatedAt: PR_CREATED_AT,
    commitShas: [],
  });
  assert.deepEqual(nothing, { sessions: [], matchedBy: "none" });

  // A session a previous run parsed and found no file edit in never joins
  // another pull request; one nobody has parsed yet still does.
  const readOnly = await seed("read-only", { headSha: sha("e"), hasFileEdits: false });
  const withEdits = await seed("with-edits", { headSha: sha("e"), hasFileEdits: true });

  const filtered = await matchSessions({
    repoFullName: REPO,
    branch: BRANCH,
    prCreatedAt: PR_CREATED_AT,
    commitShas: [sha("e")],
  });
  assert.deepEqual(filtered.sessions.map((session) => session.id), [withEdits.id]);
  assert.ok(!filtered.sessions.some((session) => session.id === readOnly.id));

  // The branch fallback answers the same way.
  const fallback = await matchSessions({
    repoFullName: REPO,
    branch: BRANCH,
    prCreatedAt: PR_CREATED_AT,
    commitShas: [sha("f")],
  });
  assert.ok(!fallback.sessions.some((session) => session.id === readOnly.id));
  assert.ok(fallback.sessions.some((session) => session.id === withEdits.id));
});

test("a hit through recentShas alone counts only for sessions on the pull request's branch", {
  skip: !database,
}, async (t) => {
  const repo = `${REPO}-stacked`;
  const user = await prisma.user.upsert({
    where: { githubId: -116 },
    create: { githubId: -116, githubLogin: "matching-db-test-stacked" },
    update: {},
  });
  const seed = (claudeSessionId: string, overrides: Record<string, unknown>) =>
    prisma.session.create({
      data: {
        userId: user.id,
        claudeSessionId,
        contentHash: claudeSessionId,
        repoFullName: repo,
        branch: BRANCH,
        headSha: sha("0"),
        recentShas: [],
        startedAt: PR_CREATED_AT,
        endedAt: PR_CREATED_AT,
        rawPath: "none",
        sizeBytes: 0,
        ...overrides,
      },
    });
  t.after(async () => {
    await prisma.session.deleteMany({ where: { repoFullName: repo } });
    await prisma.user.delete({ where: { id: user.id } });
  });
  await prisma.session.deleteMany({ where: { repoFullName: repo } });

  // The pull request is the one commit a. A branch stacked on it has a in its
  // history and its own commit e on top.
  await seed("stacked", {
    branch: "feat/stacked",
    headSha: sha("e"),
    recentShas: [sha("e"), sha("a")],
    commits: [{ sha: sha("e"), records: 3 }],
  });
  // The pull request's own branch, last commit amended since: only a is left.
  const amended = await seed("amended", {
    headSha: sha("f"),
    recentShas: [sha("f"), sha("a")],
    commits: [{ sha: sha("f"), records: 3 }],
  });
  // Made a itself, then moved on to a branch whose history does not hold it: the
  // mark is the only thing left that says so.
  const moved = await seed("moved", {
    branch: "later-branch",
    headSha: sha("9"),
    recentShas: [sha("9")],
    commits: [{ sha: sha("a"), records: 2 }, { sha: sha("9"), records: 4 }],
  });

  const match = await matchSessions({
    repoFullName: repo,
    branch: BRANCH,
    prCreatedAt: PR_CREATED_AT,
    commitShas: [sha("a")],
  });
  assert.equal(match.matchedBy, "sha");
  assert.deepEqual(match.sessions.map((session) => session.id).sort(), [amended.id, moved.id].sort());
});
