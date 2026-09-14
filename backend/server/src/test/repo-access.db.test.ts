import assert from "node:assert/strict";
import { test } from "node:test";
import type { Octokit } from "@octokit/rest";
import { reposOf, userRepos } from "../auth.js";
import { prisma } from "../db.js";
import { matchSessions, withRepoAccess } from "../matching.js";

const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

const REPO = "repo-access-db-test/private";
const BRANCH = "feat/x";
const SHA = "a".repeat(40);
const NOW = new Date("2026-09-14T12:00:00.000Z");

/** GitHub as the installation sees it: the status the collaborator check answers per login. */
function github(status: (login: string) => number): Octokit {
  return {
    rest: {
      repos: {
        checkCollaborator: async ({ username }: { username: string }) => {
          const code = status(username);
          if (code === 204) return { status: 204 };
          throw Object.assign(new Error(`HTTP ${code}`), { status: code });
        },
      },
    },
  } as unknown as Octokit;
}

test("naming a repository in an upload opens nothing: GitHub decides who reads it and who joins its pull requests", {
  skip: !database,
}, async (t) => {
  const [member, stranger] = await Promise.all(
    [
      [-12, "repo-access-db-test-member"],
      [-13, "repo-access-db-test-stranger"],
    ].map(([githubId, githubLogin]) =>
      prisma.user.upsert({
        where: { githubId: githubId as number },
        create: { githubId: githubId as number, githubLogin: githubLogin as string },
        update: {},
      }),
    ),
  );

  const clean = async () => {
    await prisma.analysis.deleteMany({ where: { repoFullName: REPO } });
    await prisma.session.deleteMany({ where: { repoFullName: REPO } });
  };
  t.after(async () => {
    await clean();
    await prisma.user.deleteMany({ where: { id: { in: [member.id, stranger.id] } } });
  });
  await clean();

  const seed = (userId: string, claudeSessionId: string) =>
    prisma.session.create({
      data: {
        userId,
        claudeSessionId,
        contentHash: claudeSessionId,
        repoFullName: REPO,
        branch: BRANCH,
        headSha: SHA,
        recentShas: [],
        startedAt: NOW,
        endedAt: NOW,
        rawPath: "none",
        sizeBytes: 1,
      },
    });
  const own = await seed(member.id, "member-session");
  // The repository's name and the pull request's commit: everything the upload
  // route checks, and everything a stranger can read off a public repository.
  await seed(stranger.id, "stranger-session");

  // Reading. GitHub not answering is not a "yes", and nothing is remembered from it.
  const down = async () => {
    throw new Error("HTTP 502");
  };
  const onlyMember = async (_repo: string, login: string) => login === member.githubLogin;
  assert.deepEqual(await userRepos(member.id, down), []);
  // A teammate sees the repository before any pull request of theirs is analysed.
  assert.deepEqual(await userRepos(member.id, onlyMember), [REPO]);
  assert.deepEqual(await userRepos(stranger.id, onlyMember), []);

  // Matching.
  const { sessions } = await matchSessions({
    repoFullName: REPO,
    branch: BRANCH,
    prCreatedAt: NOW,
    commitShas: [SHA],
  });
  assert.equal(sessions.length, 2);
  const kept = await withRepoAccess(
    github((login) => (login === member.githubLogin ? 204 : 404)),
    REPO,
    sessions,
  );
  assert.deepEqual(
    kept.map((session) => session.id),
    [own.id],
  );
  // Here an outage throws, so the job retries instead of dropping everyone.
  await assert.rejects(withRepoAccess(github(() => 502), REPO, sessions));

  // The meter. What the queue records is what puts a repository on it.
  assert.deepEqual(await reposOf([member.id]), []);
  await prisma.analysis.create({
    data: {
      repoFullName: REPO,
      prNumber: 1,
      prHeadSha: SHA,
      sessionIds: kept.map((session) => session.id),
      stage: "deep",
      outcome: "published",
      signals: [],
    },
  });
  assert.deepEqual(await reposOf([member.id]), [REPO]);
  assert.deepEqual(await reposOf([stranger.id]), []);
});
