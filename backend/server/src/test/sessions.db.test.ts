import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { gzipSync } from "node:zlib";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { candidateDigest, prCandidateDigest } from "../cascade.js";
import { prisma } from "../db.js";
import { matchSessions } from "../matching.js";
import { backfillDigests, reusableAnalysis } from "../queue.js";
import { gitMoved, onlyLooks, registerSessionRoutes, supersedes } from "../routes/sessions.js";
import { hashToken } from "../tokens.js";
import type { Candidate } from "isy/types";

// The seeded pull requests name an installation GitHub never issued, so a real
// App in the local .env answers the upload's access check with a 404 and nothing
// queues. Without an App there is nobody to ask, and the upload queues as before.
delete process.env.GITHUB_APP_ID;

const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

const REPO = "acme/sessions-db-test";
const TOKEN = "sessions-db-test-token";
const sha = (char: string): string => char.repeat(40);

let app: FastifyInstance;
let userId: string;
let dataDir: string;
const savedDataDir = process.env.ISY_DATA_DIR;
/** What the route warned about, as the lines its logger wrote. */
const warnings: string[] = [];

/** A gzipped transcript of a given size, so "grew" is a real difference. */
function transcript(lines: number): { body: string; hash: string } {
  const jsonl = Array.from({ length: lines }, (_, index) =>
    JSON.stringify({ type: "user", uuid: `u${index}`, message: { role: "user", content: "x" } }),
  ).join("\n");
  const gz = gzipSync(Buffer.from(jsonl, "utf8"));
  return {
    body: gz.toString("base64"),
    hash: `sha256:${createHash("sha256").update(jsonl).digest("hex")}`,
  };
}

function payload(
  sessionId: string,
  lines: number,
  endedAt: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const { body, hash } = transcript(lines);
  return {
    sessionId,
    contentHash: hash,
    startedAt: "2026-08-20T09:00:00Z",
    endedAt,
    git: { remote: REPO, branch: "main", headSha: sha("a"), recentShas: [] },
    transcript: body,
    ...extra,
  };
}

async function post(body: Record<string, unknown>, token = TOKEN) {
  return app.inject({
    method: "POST",
    url: "/api/v1/sessions",
    headers: { authorization: `Bearer ${token}` },
    payload: body,
  });
}

/** A key of its own: the hourly limit counts per key, and a burst would spend the shared one. */
async function ownKey(label: string): Promise<string> {
  const token = `${TOKEN}-${label}`;
  await prisma.apiToken.upsert({
    where: { tokenHash: hashToken(token) },
    create: { tokenHash: hashToken(token), userId },
    update: { userId, revokedAt: null },
  });
  return token;
}

before(async () => {
  if (!database) return;

  dataDir = await mkdtemp(join(tmpdir(), "isy-sessions-db-"));
  process.env.ISY_DATA_DIR = dataDir;

  const user = await prisma.user.upsert({
    where: { githubId: -2 },
    create: { githubId: -2, githubLogin: "sessions-db-test" },
    update: {},
  });
  userId = user.id;

  await prisma.apiToken.upsert({
    where: { tokenHash: hashToken(TOKEN) },
    create: { tokenHash: hashToken(TOKEN), userId },
    update: { userId, revokedAt: null },
  });

  app = Fastify({ logger: { level: "warn", stream: { write: (line: string) => void warnings.push(line) } } });
  await registerSessionRoutes(app);
  await app.ready();
});

after(async () => {
  if (!database) return;
  await app.close();
  await prisma.session.deleteMany({ where: { userId } });
  await prisma.prState.deleteMany({ where: { repoFullName: REPO } });
  // Scoped to this test's repository: the dev database is shared with real work.
  await prisma.job.deleteMany({
    where: { kind: "analyze_pr", payload: { path: ["repoFullName"], equals: REPO } },
  });
  if (savedDataDir === undefined) delete process.env.ISY_DATA_DIR;
  else process.env.ISY_DATA_DIR = savedDataDir;
});

test("a session that grows across commits replaces itself instead of piling up", {
  skip: !database,
}, async () => {
  const sessionId = `grow-${Date.now()}`;

  const first = await post(payload(sessionId, 10, "2026-08-20T10:00:00Z"));
  assert.equal(first.statusCode, 201);
  const firstRow = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: sessionId } });
  const firstPath = firstRow.rawPath;
  // What an analysis of the read-only prefix would have recorded.
  await prisma.session.update({ where: { id: firstRow.id }, data: { hasFileEdits: false } });

  const second = await post(payload(sessionId, 40, "2026-08-20T11:00:00Z"));
  assert.equal(second.statusCode, 200);

  // The old key was (claudeSessionId, contentHash), so a grown session left the
  // earlier prefix of itself behind to be matched and analysed a second time.
  const rows = await prisma.session.findMany({ where: { userId, claudeSessionId: sessionId } });
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0]!.rawPath, firstPath);
  // The grown version is judged afresh, or it could never match a pull request again.
  assert.equal(rows[0]!.hasFileEdits, null);

  const exists = (path: string) => readFile(path).then(() => true, () => false);
  assert.equal(await exists(rows[0]!.rawPath), true);
  // Every version is a prefix of the one that replaced it, so keeping the old
  // file would grow the volume quadratically across a session's commits.
  assert.equal(await exists(firstPath), false);
});

test("a byte-identical re-upload is answered without writing anything", {
  skip: !database,
}, async () => {
  const sessionId = `same-${Date.now()}`;
  const body = payload(sessionId, 12, "2026-08-20T10:00:00Z");

  assert.equal((await post(body)).statusCode, 201);

  const again = await post(body);
  assert.equal(again.statusCode, 200);
  assert.equal(again.json().deduplicated, true);
});

test("the browser's session token cannot upload", { skip: !database }, async () => {
  const web = "sessions-db-test-web-token";
  await prisma.apiToken.upsert({
    where: { tokenHash: hashToken(web) },
    create: { tokenHash: hashToken(web), userId, kind: "web" },
    update: { userId, kind: "web", revokedAt: null },
  });
  const sessionId = `web-${Date.now()}`;
  const refused = await app.inject({
    method: "POST",
    url: "/api/v1/sessions",
    headers: { authorization: `Bearer ${web}` },
    payload: payload(sessionId, 12, "2026-08-20T10:00:00Z"),
  });
  assert.equal(refused.statusCode, 403);
  assert.equal(await prisma.session.count({ where: { userId, claudeSessionId: sessionId } }), 0);
});

test("a commit after the session ended is news even when the transcript is not", () => {
  const stored = {
    repoFullName: REPO,
    branch: "main",
    headSha: sha("a"),
    recentShas: [sha("a")],
    commits: [] as { sha: string; records: number }[],
  };
  assert.equal(gitMoved(stored, { ...stored }), false);
  assert.equal(
    gitMoved(stored, {
      ...stored,
      branch: "feat",
      headSha: sha("b"),
      recentShas: [sha("b"), sha("a")],
      commits: [{ sha: sha("b"), records: 16 }],
    }),
    true,
  );

  // HEAD is read at upload time. An old session re-sent from a checkout that has
  // moved on would otherwise be stamped with commits it never made.
  assert.equal(
    gitMoved(stored, { ...stored, branch: "feat", headSha: sha("b"), recentShas: [sha("b"), sha("a")] }),
    false,
  );

  // jsonb hands the marks back in its own key order, which is not a change.
  const marked = { ...stored, commits: [{ sha: sha("b"), records: 16 }] };
  const reordered = JSON.parse('[{"records":16,"sha":"' + sha("b") + '"}]');
  assert.equal(gitMoved({ ...marked, commits: reordered }, marked), false);

  // A client that lost its state sends fewer marks, or none: it saw no new commit.
  assert.equal(gitMoved(marked, stored), false);
  // The same commit counted again is not a new one either.
  assert.equal(gitMoved(marked, { ...stored, commits: [{ sha: sha("b"), records: 20 }] }), false);
});

test("a byte-identical re-upload after a commit moves the SHAs and wakes the pull request", {
  skip: !database,
}, async () => {
  const stamp = Date.now() + 2;
  const branch = `after-${stamp}`;
  const prNumber = 920_000 + (stamp % 1000);
  const sessionId = `after-${stamp}`;

  // The session ended on main; the branch and its commit came afterwards.
  await post(payload(sessionId, 12, "2026-08-20T10:00:00Z"));
  await openPr(prNumber, branch);

  const commits = [{ sha: sha("d"), records: 12 }];
  const git = { remote: REPO, branch, headSha: sha("d"), recentShas: [sha("d"), sha("a")] };
  const again = await post(payload(sessionId, 12, "2026-08-20T10:00:00Z", { git, commits }));
  assert.equal(again.json().deduplicated, true);

  const row = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: sessionId } });
  assert.equal(row.branch, branch);
  assert.equal(row.headSha, sha("d"));
  assert.deepEqual(row.commits, commits);

  const jobs = await prisma.job.findMany({ where: { kind: "analyze_pr", status: "pending" } });
  const mine = jobs.filter(
    (job) => (job.payload as { prNumber?: number } | null)?.prNumber === prNumber,
  );
  assert.equal(mine.length, 1);
});

test("a backfill naming the session's own branch moves a copy filed under another", {
  skip: !database,
}, async () => {
  const stamp = Date.now() + 7;
  const branch = `own-${stamp}`;
  const prNumber = 930_000 + (stamp % 1000);
  const sessionId = `own-${stamp}`;

  // 1.0.7's backfill filed it under the checkout it was typed in: main.
  await post(payload(sessionId, 12, "2026-08-20T10:00:00Z"));
  await openPr(prNumber, branch);
  const read = () => prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: sessionId } });

  // The same bytes from a hook on another checkout are no news, as ever.
  const git = { remote: REPO, branch, headSha: sha("d"), recentShas: [sha("d"), sha("a")] };
  await post(payload(sessionId, 12, "2026-08-20T10:00:00Z", { git }));
  assert.equal((await read()).branch, "main");
  assert.equal(await jobsFor(prNumber), 0);

  const again = await post(payload(sessionId, 12, "2026-08-20T10:00:00Z", { git: { ...git, own: true } }));
  assert.equal(again.json().deduplicated, true);
  const row = await read();
  assert.equal(row.branch, branch);
  assert.equal(row.headSha, sha("d"));
  assert.equal(await jobsFor(prNumber), 1);

  // And a changed transcript sent the same way goes there too, whatever it added.
  const other = `own-b-${stamp}`;
  await post(payload(other, 12, "2026-08-20T10:00:00Z"));
  await post(payload(other, 14, "2026-08-20T10:05:00Z", { git: { ...git, own: true } }));
  const grown = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: other } });
  assert.equal(grown.branch, branch);
});

test("a late retry cannot overwrite a newer version with an older prefix", {
  skip: !database,
}, async () => {
  const sessionId = `stale-${Date.now()}`;

  await post(payload(sessionId, 50, "2026-08-20T12:00:00Z"));
  const current = await prisma.session.findFirstOrThrow({
    where: { userId, claudeSessionId: sessionId },
  });

  // The shape of a queued upload from before a crash landing after a fresh one.
  const late = await post(payload(sessionId, 5, "2026-08-20T09:30:00Z"));
  assert.equal(late.statusCode, 200);
  assert.equal(late.json().deduplicated, true);

  const after = await prisma.session.findFirstOrThrow({
    where: { userId, claudeSessionId: sessionId },
  });
  assert.equal(after.contentHash, current.contentHash);
  assert.equal(after.sizeBytes, current.sizeBytes);
});

test("stores the commit chronology the client sends", { skip: !database }, async () => {
  const sessionId = `marks-${Date.now()}`;
  const commits = [
    { sha: sha("b"), records: 23 },
    { sha: sha("c"), records: 41 },
  ];

  await post(payload(sessionId, 20, "2026-08-20T10:00:00Z", { commits }));

  const row = await prisma.session.findFirstOrThrow({
    where: { userId, claudeSessionId: sessionId },
  });
  assert.deepEqual(row.commits, commits);
});

test("the plan block reports only credits the plan can spend", { skip: !database }, async (t) => {
  // Five referral credits on free: the gate never spends them, so the CLI must
  // not read them as room left.
  await prisma.creditEntry.create({ data: { userId, delta: 5, reason: "referral" } });
  t.after(async () => {
    await prisma.creditEntry.deleteMany({ where: { userId } });
    await prisma.user.update({ where: { id: userId }, data: { plan: "free", renewsAt: null } });
  });

  const onFree = await post(payload(`credits-free-${Date.now()}`, 2, "2026-08-20T10:00:00Z"));
  assert.equal(onFree.json().plan.credits, 0);

  await prisma.user.update({
    where: { id: userId },
    data: { plan: "solo", renewsAt: new Date(Date.now() + 24 * 60 * 60 * 1000) },
  });
  const onSolo = await post(payload(`credits-solo-${Date.now()}`, 2, "2026-08-20T10:00:00Z"));
  assert.equal(onSolo.json().plan.credits, 5);
});

test("an upload with no pull request waiting queues nothing", { skip: !database }, async () => {
  const sessionId = `queued-${Date.now()}`;
  const before = await prisma.job.count();

  await post(payload(sessionId, 15, "2026-08-20T10:00:00Z"));
  await post(payload(sessionId, 60, "2026-08-20T11:00:00Z"));

  // Stage 0 used to run per upload, which parsed a growing transcript once per
  // commit — more work than the pull request path it was meant to save. It now
  // runs when a pull request first needs it, and is stored for every later push.
  // An open pull request on the branch is the one thing that does queue work,
  // and the next test is that case.
  assert.equal(await prisma.job.count(), before);
});

/** The row the webhook leaves behind for a pull request it could not analyse yet. */
async function openPr(prNumber: number, branch: string): Promise<void> {
  await prisma.prState.create({
    data: {
      repoFullName: REPO,
      prNumber,
      state: "open",
      branch,
      analyzePayload: {
        repoFullName: REPO,
        prNumber,
        prHeadSha: sha("a"),
        installationId: 1,
        branch,
        prTitle: "late session",
        prCreatedAt: "2026-08-20T09:30:00Z",
      },
    },
  });
}

test("a session uploaded after its pull request opened queues the analysis", {
  skip: !database,
}, async () => {
  const stamp = Date.now();
  const branch = `late-${stamp}`;
  const prNumber = 900_000 + (stamp % 1000);
  const git = { remote: REPO, branch, headSha: sha("a"), recentShas: [] };
  await openPr(prNumber, branch);

  // The webhook already ran against an empty database and stayed silent. Before
  // this, only a later push could bring the pull request back, and a pull
  // request opened after the last commit never gets one.
  await post(payload(`late-${stamp}`, 15, "2026-08-20T10:00:00Z", { git }));

  const jobs = await prisma.job.findMany({ where: { kind: "analyze_pr", status: "pending" } });
  const mine = jobs.filter(
    (job) => (job.payload as { prNumber?: number } | null)?.prNumber === prNumber,
  );
  assert.equal(mine.length, 1);
});

/** Jobs waiting on one pull request of this test's repository. */
async function jobsFor(prNumber: number): Promise<number> {
  const jobs = await prisma.job.findMany({ where: { kind: "analyze_pr", status: "pending" } });
  return jobs.filter((job) => (job.payload as { prNumber?: number } | null)?.prNumber === prNumber).length;
}

/** The transcript fields of an upload made of these records. */
function recorded(records: Record<string, unknown>[]): { contentHash: string; transcript: string } {
  const jsonl = records.map((record) => JSON.stringify(record)).join("\n");
  return {
    contentHash: `sha256:${createHash("sha256").update(jsonl).digest("hex")}`,
    transcript: gzipSync(Buffer.from(jsonl, "utf8")).toString("base64"),
  };
}

function call(timestamp: string, name: string, input: Record<string, unknown>): Record<string, unknown> {
  const id = `${name}-${timestamp}`;
  return {
    type: "assistant",
    uuid: id,
    timestamp,
    message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] },
  };
}

const EDIT = { file_path: "a.ts", old_string: "a", new_string: "b" };
const WORKED = "2026-08-20T10:00:00.000Z";
const RESUMED = "2026-08-21T09:00:00.000Z";

/**
 * A session that edited on `home` and is resumed from `elsewhere`, where a pull
 * request is open, and there makes one more call.
 */
async function resume(
  label: string,
  name: string,
  input: Record<string, unknown>,
  commits: { before?: { sha: string; records: number }[]; after?: { sha: string; records: number }[] } = {},
  homeBranch?: string,
) {
  return resumeAdding(label, [call(RESUMED, name, input)], commits, homeBranch);
}

async function resumeAdding(
  label: string,
  added: Record<string, unknown>[],
  commits: { before?: { sha: string; records: number }[]; after?: { sha: string; records: number }[] } = {},
  homeBranch?: string,
) {
  const stamp = `${label}-${Date.now()}`;
  const home = homeBranch ?? `home-${stamp}`;
  const elsewhere = `elsewhere-${stamp}`;
  const prNumber = 930_000 + Math.floor(Math.random() * 60_000);
  const before = [call(WORKED, "Edit", EDIT)];
  const here = { remote: REPO, branch: home, headSha: sha("b"), recentShas: [sha("b")] };
  const key = await ownKey(`resume-${label}`);
  await post(payload(stamp, 1, WORKED, { ...recorded(before), git: here, commits: commits.before }), key);
  await openPr(prNumber, elsewhere);

  const after = recorded([...before, ...added]);
  const there = { remote: REPO, branch: elsewhere, headSha: sha("c"), recentShas: [sha("c")] };
  const answer = await post(payload(stamp, 1, RESUMED, { ...after, git: there, commits: commits.after }), key);
  assert.equal(answer.statusCode, 200);

  const row = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: stamp } });
  return { row, home, elsewhere, prNumber, contentHash: after.contentHash };
}

test("a resume that only reads, from another branch, moves nothing", { skip: !database }, async () => {
  const marks = [{ sha: sha("b"), records: 1 }];
  // With marks or without: the first session in a repository runs before its hooks exist.
  for (const commits of [{ before: marks, after: marks }, {}]) {
    const { row, home, prNumber, contentHash } = await resume("read", "Read", { file_path: "a.ts" }, commits);
    assert.equal(row.branch, home);
    assert.equal(row.headSha, sha("b"));
    assert.deepEqual(row.recentShas, [sha("b")]);
    assert.deepEqual(row.commits, commits.after ?? []);
    assert.equal(await jobsFor(prNumber), 0, "the other branch's pull request is not woken");

    // The new version is still the one kept.
    assert.equal(row.contentHash, contentHash);
    assert.equal(row.endedAt.toISOString(), RESUMED);
  }
  const { row, home } = await resume("look", "Bash", { command: "git log --oneline -5 | head -3" });
  assert.equal(row.branch, home);
});

test("a resume that writes goes where the work is", { skip: !database }, async () => {
  for (const [name, input] of [
    ["Edit", EDIT],
    ["Bash", { command: "echo x > a.ts" }],
  ] as const) {
    const marks = [{ sha: sha("b"), records: 1 }];
    const { row, elsewhere, prNumber } = await resume("write", name, input, { before: marks, after: marks });
    assert.equal(row.branch, elsewhere, name);
    assert.equal(row.headSha, sha("c"), name);
    assert.deepEqual(row.commits, marks, "and stays on the pull request it committed on");
    assert.equal(await jobsFor(prNumber), 1, name);
  }
});

test("a resume that commits or branches goes there, where no hook left a mark", { skip: !database }, async () => {
  for (const command of [
    "git add -A && git commit -m 'add retry'",
    "git checkout -b feat/y",
    "git switch -c feat/y",
    "HUSKY=0 git commit -m x",
    "git push -u origin feat/y",
    "npm version patch",
  ]) {
    const { row, elsewhere, prNumber } = await resume("commit", "Bash", { command });
    assert.equal(row.branch, elsewhere, command);
    assert.equal(row.headSha, sha("c"), command);
    assert.equal(await jobsFor(prNumber), 1, command);

    const match = await matchSessions({
      repoFullName: REPO,
      branch: elsewhere,
      prCreatedAt: new Date(RESUMED),
      commitShas: [sha("c")],
    });
    assert.ok(match.sessions.some((session) => session.id === row.id), command);
  }
});

test("a shell call the scan cannot read, or one run by another tool, goes there", { skip: !database }, async () => {
  for (const [name, input] of [
    ["Bash", { cmd: "git commit -m x" }],
    ["Bash", { command: ["git", "commit", "-m", "x"] }],
    ["Monitor", { command: "git commit -m x", description: "d" }],
  ] as const) {
    const { row, elsewhere } = await resume("unread-shell", name, input);
    assert.equal(row.branch, elsewhere, JSON.stringify(input));
  }
  const { row, home } = await resume("monitor-look", "Monitor", { command: "tail -f log", description: "d" });
  assert.equal(row.branch, home);
});

test("a resume through an MCP tool goes there: nothing says whether it looked or committed", { skip: !database }, async () => {
  const { row, elsewhere } = await resume("mcp", "mcp__git__git_commit", { message: "add retry" });
  assert.equal(row.branch, elsewhere);
});

test("only a shell call known to look counts as looking", () => {
  for (const command of [
    "git commit -m x",
    "git commit",
    "  git commit --amend --no-edit",
    "sudo git commit -m x",
    "git -C app commit -m x",
    'git -C "my repo" commit -m x',
    "git -c user.name=x -c user.email=y commit -m x",
    "git --no-pager commit -m x",
    "git --git-dir .git commit -m x",
    "git --work-tree . commit -m x",
    "cd app && git add . && git commit -m x",
    "npm test; git commit -m x",
    "git status\ngit commit -m x",
    "HUSKY=0 git commit -m x",
    "GIT_AUTHOR_DATE=now git commit -m x",
    "env FOO=1 git commit -m x",
    "command git commit -m x",
    "time git commit -m x",
    "nice git commit -m x",
    "(git commit -m x)",
    "{ git commit -m x; }",
    "if git commit -m x; then echo ok; fi",
    "bash -c 'git add . && git commit -m x'",
    'sh -c "git commit -m x"',
    "git log | xargs git commit -m x",
    "cat a.sh | sh",
    "find . -name x -exec git commit -m y {} +",
    "echo $(git commit -m x)",
    "echo `git commit -m x`",
    "echo $(ls $(git commit -m x))",
    "# don't\ngit commit -m x",
    "git ci -m x",
    "git commit-tree HEAD^{tree}",
    "mygit commit",
    "git am x.patch",
    "git cherry-pick abc1234",
    "git merge feature",
    "git rebase main",
    "git revert HEAD",
    "git pull origin main",
    "git push -u origin feat/y",
    "gh pr create --fill",
    "gh pr merge 3",
    "npm version patch",
    "make commit",
    "./scripts/commit.sh",
    "npm run release",
    "git checkout -b feat/y",
    "git checkout -B feat/y origin/main",
    "git checkout --quiet -b feat/y",
    "git checkout -qb feat/y",
    "git switch -c feat/y",
    "git switch -C feat/y",
    "git switch --create feat/y",
    "git switch --force-create feat/y",
    "git branch feat/y && git switch feat/y",
    "git branch -D feat/y",
    "git tag v1",
    "git worktree add -b feat/y ../x",
    "git checkout -bnew",
    "git checkout --orphan=new",
    "git checkout -t origin/x",
    "git checkout --track origin/x",
    "git switch -cnew",
    "git switch --create=new",
    "git switch -t origin/x",
    "git status # see what's changed\ngit add . && git commit -m x",
    "ls # don't care\ngit commit -m x",
    "git log -1 # today's\ngit merge feature",
    "cd app # let's go\nnpm version patch",
    "cat a.ts # it's fine\n./release.sh",
    'grep -n "<<EOF" a.sh\ngit commit -m x',
    'echo "a <<b"\ngit commit -m x',
    "cat <<< word\ngit commit -m x",
    "echo it\\'s; git commit -m x",
    'echo \\"; git commit -m x',
    "X=`./release.sh`",
    "X=<(./release.sh)",
    "ls # <<EOF\ngit commit -m x",
    "echo \\<<EOF\ngit commit -m x",
    "echo $((1<<x))\ngit commit -m x",
    // Bash reads the whole word as the delimiter, so the body ends before the commit.
    "cat <<EOF-1\nbody\nEOF-1\ngit commit -m x",
    "cat <<END.txt\nbody\nEND.txt\ngit commit -m x",
    "cat <<E'O'F\nbody\nEOF\ngit commit -m x",
    "cat <<EO\\F\nbody\nEOF\ngit commit -m x",
    // An unquoted body runs what it substitutes.
    "cat <<EOF\n$(git commit -m x)\nEOF",
    "cat <<EOF\n`git commit -m x`\nEOF",
    "cat <<-EOF\n\t$(git commit -m x)\n\tEOF",
    // Nor does it take a backslash-newline as a break, so its delimiter can be split in two.
    "cat <<EOF\nEO\\\nF\ngit commit -m x\nEOF",
    "cat <<-EOF\n\tEO\\\nF\ngit commit -m x\n\tEOF",
  ]) {
    assert.equal(onlyLooks(command), false, command);
  }

  for (const command of [
    "",
    "git status",
    "git log --oneline -5",
    "git log --grep='git commit'",
    "git log -b",
    "git show HEAD",
    "git diff HEAD~1",
    "git blame src/commit.ts",
    "git fetch origin",
    "git stash list",
    "git --no-pager log",
    "git -C app status",
    "git -c a=b show",
    "PAGER=cat git log",
    "git checkout main",
    "git checkout feat/-b",
    "git checkout -- a.ts",
    "git switch main",
    "git switch feat/-c",
    "git branch",
    "git branch -a",
    "git branch --show-current",
    "git tag -l",
    "ls",
    "ls -la src | head -5",
    "cd app && ls",
    "wc -l a.ts || true",
    "X=1; echo $X",
    "find . -name '*.ts'",
    "gh pr view 12",
    'echo "$(git rev-parse HEAD)"',
    "echo 'git commit -m x'",
    'grep -rn "git commit" docs',
    "cat <<EOF\ngit commit -m x\nEOF",
    "# look first\ngit status",
    "cat -n <<'EOF'\ngit commit -m x\nEOF\ngit status",
    "git status # what's left",
    "cd app && cat > /tmp/note <<'EOF'\nhello\nEOF",
    'grep "a\\"b" a.ts',
    "cat <<'EOF'\n$(git commit -m x)\n`git commit -m x`\nEOF",
    'cat <<"EOF"\n$(git commit -m x)\nEOF',
    "cat << EOF\nbody\nEOF",
    "cat <<-EOF\n\tbody\n\tEOF",
    "cat <<EOF | head -1\nbody\nEOF",
    "cat <<EOF;ls\nbody\nEOF",
    "cat <<'EOF'\nEO\\\nF\ngit commit -m x\nEOF",
    'cat <<"EOF"\nEO\\\nF\ngit commit -m x\nEOF',
  ]) {
    assert.equal(onlyLooks(command), true, command);
  }
});

test("telling a look from a shell call gets through 200 KB of text built to stall it", () => {
  const size = 200_000;
  const fill = (unit: string): string => unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
  for (const command of [
    `git ${fill("-x ")}`,
    `git ${fill("-c a ")}`,
    `${fill("a=b ")}git commit`,
    `${fill("a=")} git commit`,
    `find ${fill("a ")}`,
    `git branch ${fill("-a ")}x`,
    `git -c ${fill("a")}`,
    `git checkout ${fill("a ")}`,
    `git checkout ${fill("- ")}`,
    `git checkout ${" ".repeat(size)}`,
    `git switch ${fill("-b ")}`,
    `git switch ${" ".repeat(size)}`,
    `git${" ".repeat(size)}`,
    `${" ".repeat(size)}git`,
    `sudo${" ".repeat(size)}`,
    fill("git "),
    fill("git commit-"),
    fill("git checkout ;"),
    fill("git switch &&"),
    fill("$("),
    fill("<<EOF\n"),
  ]) {
    const started = performance.now();
    onlyLooks(command);
    const took = performance.now() - started;
    assert.ok(took < 1000, `took ${Math.round(took)}ms on ${JSON.stringify(command.slice(0, 24))}…`);
  }
});

test("a subagent moves a session by what it wrote, or by nothing having come back of it", { skip: !database }, async () => {
  const agent = (id: string): Record<string, unknown> => ({
    type: "assistant",
    uuid: `u-${id}`,
    timestamp: RESUMED,
    message: { role: "assistant", content: [{ type: "tool_use", id, name: "Agent", input: { prompt: "look" } }] },
  });
  const answer = (id: string, extra: Record<string, unknown>, is_error = false): Record<string, unknown> => ({
    type: "user",
    uuid: `a-${id}`,
    timestamp: RESUMED,
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "done", is_error }] },
    ...extra,
  });
  const edits = (count: number) => ({ toolUseResult: { toolStats: { editFileCount: count } } });
  const cases: [string, Record<string, unknown>[], boolean][] = [
    ["nothing came back", [agent("t1")], true],
    ["it counted its edits", [agent("t1"), answer("t1", edits(2))], true],
    ["it edited nothing", [agent("t1"), answer("t1", edits(0))], false],
    ["it failed", [agent("t1"), answer("t1", {}, true)], false],
    [
      "its records came back",
      [
        agent("t1"),
        {
          type: "user",
          uuid: "s1",
          timestamp: RESUMED,
          isSidechain: true,
          parentToolUseID: "t1",
          message: { role: "user", content: "look" },
        },
      ],
      false,
    ],
  ];
  for (const [label, added, moves] of cases) {
    const { row, home, elsewhere } = await resumeAdding(`agent-${moves}`, added);
    assert.equal(row.branch, moves ? elsewhere : home, label);
  }
});

test("what a resume added is found among blank lines and long records", { skip: !database }, async () => {
  const text = (timestamp: string, body: string): Record<string, unknown> => ({
    type: "assistant",
    uuid: `t-${timestamp}`,
    timestamp,
    message: { role: "assistant", content: [{ type: "text", text: body }] },
  });
  const stamp = `among-${Date.now()}`;
  const home = `home-${stamp}`;
  const before = [call(WORKED, "Edit", EDIT)];
  await post(
    payload(stamp, 1, WORKED, { ...recorded(before), git: { remote: REPO, branch: home, headSha: sha("b"), recentShas: [] } }),
  );

  const plain = [
    ...before.map((record) => JSON.stringify(record)),
    "\n".repeat(50_000),
    JSON.stringify(text(RESUMED, "x".repeat(2_000_000))),
    "not json",
    JSON.stringify(call(RESUMED, "Edit", EDIT)),
  ].join("\n");
  const answer = await post(
    payload(stamp, 1, RESUMED, {
      contentHash: `sha256:${createHash("sha256").update(plain).digest("hex")}`,
      transcript: gzipSync(plain).toString("base64"),
      git: { remote: REPO, branch: `elsewhere-${stamp}`, headSha: sha("c"), recentShas: [] },
    }),
  );
  assert.equal(answer.statusCode, 200);
  const row = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: stamp } });
  assert.equal(row.branch, `elsewhere-${stamp}`);
});

test("a resume past what is read follows the checkout, whatever comes after", { skip: !database }, async () => {
  const output = (index: number): Record<string, unknown> => ({
    type: "user",
    uuid: `r${index}`,
    timestamp: RESUMED,
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t${index}`, content: "x".repeat(500_000) }] },
  });
  const reads = Array.from({ length: 40 }, (_, index) => output(index));
  for (const added of [
    reads,
    [...reads, call(RESUMED, "Edit", EDIT)],
    [...reads, call(RESUMED, "Bash", { command: "git commit -m x" })],
  ]) {
    warnings.length = 0;
    const { row, elsewhere } = await resumeAdding("past", added);
    assert.equal(row.branch, elsewhere);
    assert.ok(warnings.some((line) => line.includes(row.id)), "and the log says which session");
  }
});

test("a resume of empty blocks follows the checkout without holding the server's memory", { skip: !database }, async () => {
  const blocks = (index: number, empties: number): Record<string, unknown> => ({
    type: "user",
    uuid: `b${index}`,
    timestamp: RESUMED,
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t${index}` }, ...new Array(empties).fill({})] },
  });

  // Three bytes each and an object each in the parser: under 20 KB gzipped held a gigabyte.
  const bomb = Array.from({ length: 15 }, (_, index) => blocks(index, 300_000));
  assert.ok(gzipSync(Buffer.from(bomb.map((record) => JSON.stringify(record)).join("\n"))).length < 20_000);
  let peak = 0;
  const baseline = process.memoryUsage().heapUsed;
  const sample = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().heapUsed - baseline);
  }, 5);
  const { row, elsewhere } = await resumeAdding("blocks", bomb);
  clearInterval(sample);
  assert.ok(peak < 300 * 1024 * 1024, `the heap grew by ${Math.round(peak / 1024 / 1024)} MB`);
  assert.equal(row.branch, elsewhere, "what was not read has not said it only looked");

  // Few enough on each line, too many together.
  const split = await resumeAdding("blocks-split", Array.from({ length: 3 }, (_, index) => blocks(index, 30_000)));
  assert.equal(split.row.branch, split.elsewhere);

  const look = await resumeAdding("blocks-few", [blocks(0, 4_000)]);
  assert.equal(look.row.branch, look.home, "a resume that only looked holds about this many at most");
});

test("a resume's record too long to read follows the checkout, one the stored part held does not", { skip: !database }, async () => {
  warnings.length = 0;
  const written = await resume("long", "Write", { file_path: "gen.ts", content: "x".repeat(1_100_000) });
  assert.equal(written.row.branch, written.elsewhere);
  assert.ok(warnings.some((line) => line.includes(written.row.id)), "and the log says which session");

  const stamp = `long-old-${Date.now()}`;
  const home = `home-${stamp}`;
  const before = [
    call(WORKED, "Edit", EDIT),
    {
      type: "user",
      uuid: "output",
      timestamp: WORKED,
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "x".repeat(2_000_000) }] },
    },
    call(WORKED, "Read", { file_path: "a.ts" }),
  ];
  const key = await ownKey("long");
  await post(payload(stamp, 1, WORKED, { ...recorded(before), git: { remote: REPO, branch: home, headSha: sha("b"), recentShas: [] } }), key);
  const answer = await post(
    payload(stamp, 1, RESUMED, {
      ...recorded([...before, call(RESUMED, "Read", { file_path: "b.ts" })]),
      git: { remote: REPO, branch: `elsewhere-${stamp}`, headSha: sha("c"), recentShas: [] },
    }),
    key,
  );
  assert.equal(answer.statusCode, 200);
  const row = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: stamp } });
  assert.equal(row.branch, home);
});

test("a resume of nothing but newlines is answered without holding up the server", { skip: !database }, async () => {
  // Split whole, two million stall every request for many seconds, and 140
  // million abort the process, the worker with it.
  for (const millions of [2, 140]) {
    const stamp = `newlines-${millions}-${Date.now()}`;
    const home = `home-${stamp}`;
    const plain = Buffer.alloc(millions * 1_000_000, 0x0a);
    const before = recorded([call(WORKED, "Edit", EDIT)]);
    await post(payload(stamp, 1, WORKED, { ...before, git: { remote: REPO, branch: home, headSha: sha("b"), recentShas: [] } }));
    const bomb = payload(stamp, 1, RESUMED, {
      contentHash: `sha256:${createHash("sha256").update(plain).digest("hex")}`,
      transcript: gzipSync(plain, { level: 9 }).toString("base64"),
      git: { remote: REPO, branch: `elsewhere-${stamp}`, headSha: sha("c"), recentShas: [] },
    });

    let worst = 0;
    let last = performance.now();
    const beat = setInterval(() => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
    }, 10);
    const answer = await post(bomb);
    await new Promise((resolve) => setTimeout(resolve, 20));
    clearInterval(beat);

    assert.equal(answer.statusCode, 200);
    assert.ok(worst < 1000, `the event loop stood still for ${Math.round(worst)}ms`);
    const row = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: stamp } });
    assert.equal(row.branch, `elsewhere-${stamp}`, "what cannot be read cannot say it only looked");
    assert.ok(warnings.some((line) => line.includes(row.id)), "and the log says which session");
  }
});

test("a shell call too long to read on the request path follows the checkout without holding up the server", { skip: !database }, async () => {
  // The parser's regexes are quadratic on these, and nothing can interrupt one. Each
  // alone reads as a look, so only the size can move the session.
  const size = 100_000;
  const fill = (unit: string): string => `echo ${unit.repeat(Math.ceil(size / unit.length)).slice(0, size)}`;
  // Short enough each, too long together: one record is parsed in one go.
  const split = Array.from({ length: 8 }, (_, index) => ({ type: "tool_use", id: `t${index}`, name: "Bash", input: { command: fill("sh ").slice(0, 12_000) } }));
  for (const added of [
    [call(RESUMED, "Bash", { command: fill('\\"') })],
    [call(RESUMED, "Bash", { command: fill("sh ") })],
    [{ type: "assistant", uuid: "split", timestamp: RESUMED, message: { role: "assistant", content: split } }],
  ]) {
    warnings.length = 0;
    let worst = 0;
    let last = performance.now();
    const beat = setInterval(() => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
    }, 10);
    const { row, elsewhere } = await resumeAdding("stall", added);
    await new Promise((resolve) => setTimeout(resolve, 20));
    clearInterval(beat);

    assert.ok(worst < 1000, `the event loop stood still for ${Math.round(worst)}ms`);
    assert.equal(row.branch, elsewhere, "what was not read has not said it only looked");
    assert.ok(warnings.some((line) => line.includes(row.id)), "and the log says which session");
  }

  const long = await resume("long-look", "Bash", { command: `echo ${"a".repeat(8_000)}` });
  assert.equal(long.row.branch, long.home, "a long look of an ordinary size is still a look");
});

test("where a resume's shell ran costs the server nothing to read", { skip: !database }, async () => {
  // Under a kilobyte gzipped: the parser spells out each path it edits under this.
  const cwd = "../".repeat(70_000);
  for (const [command, moves] of [
    ["sed -i s/a/b/ a", true],
    ["cd a", false],
  ] as const) {
    let worst = 0;
    let last = performance.now();
    const beat = setInterval(() => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
    }, 10);
    const { row, home, elsewhere } = await resumeAdding("far-cwd", [{ ...call(RESUMED, "Bash", { command }), cwd }]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    clearInterval(beat);

    assert.ok(worst < 1000, `the event loop stood still for ${Math.round(worst)}ms on ${command}`);
    assert.equal(row.branch, moves ? elsewhere : home, command);
  }

  // Each within the cap on shell, and each path keeps its own copy of the long directory.
  const command = `cd /${"a".repeat(8_000)} && sed -i x ${"a ".repeat(3_900)}`;
  let peak = 0;
  const baseline = process.memoryUsage().heapUsed;
  const sample = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().heapUsed - baseline);
  }, 5);
  const { row, elsewhere } = await resumeAdding("many-paths", Array.from({ length: 30 }, () => call(RESUMED, "Bash", { command })));
  clearInterval(sample);
  assert.equal(row.branch, elsewhere);
  assert.ok(peak < 300 * 1024 * 1024, `the heap grew by ${Math.round(peak / 1024 / 1024)} MB`);
});

test("a record that gives no time has not said it is old", { skip: !database }, async () => {
  // How an older Kimi CLI's session reaches the server: `context.jsonl` holds no time, on any record.
  const timeless = (record: Record<string, unknown>, timestamp?: unknown): Record<string, unknown> => {
    const { timestamp: _dropped, ...rest } = record;
    return timestamp === undefined ? rest : { ...rest, timestamp };
  };
  const read = call(WORKED, "Read", { file_path: "a.ts" });
  const cases: [string, Record<string, unknown>[], Record<string, unknown>[], boolean][] = [
    ["no time on an edit", [timeless(read)], [timeless(read), timeless(call(RESUMED, "Edit", EDIT))], true],
    ["no time on a commit", [timeless(read)], [timeless(read), timeless(call(RESUMED, "Bash", { command: "git commit -m x" }))], true],
    ["a time in numbers", [read], [read, timeless(call(RESUMED, "Edit", EDIT), Date.parse(RESUMED))], true],
    ["no time, and only reads", [timeless(read)], [timeless(read), timeless(call(RESUMED, "Read", { file_path: "b.ts" }))], false],
  ];
  const key = await ownKey("timeless");
  for (const [label, before, after, moves] of cases) {
    const stamp = `timeless-${Date.now()}-${Math.random()}`;
    const here = { remote: REPO, branch: `home-${stamp}`, headSha: sha("b"), recentShas: [] };
    await post(payload(stamp, 1, WORKED, { ...recorded(before), git: here }), key);
    const there = { remote: REPO, branch: `elsewhere-${stamp}`, headSha: sha("c"), recentShas: [] };
    assert.equal((await post(payload(stamp, 1, RESUMED, { ...recorded(after), git: there }), key)).statusCode, 200);
    const row = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: stamp } });
    assert.equal(row.branch, moves ? there.branch : here.branch, label);
  }
});

test("a resume's record that does not parse follows the checkout", { skip: !database }, async () => {
  const stamp = `torn-${Date.now()}`;
  const before = [call(WORKED, "Edit", EDIT)];
  const here = { remote: REPO, branch: `home-${stamp}`, headSha: sha("b"), recentShas: [] };
  const key = await ownKey("torn");
  await post(payload(stamp, 1, WORKED, { ...recorded(before), git: here }), key);
  // A record cut off where a live session was still being written.
  const plain = [...before.map((record) => JSON.stringify(record)), JSON.stringify(call(RESUMED, "Edit", EDIT)).slice(0, -5)].join("\n");
  const there = { remote: REPO, branch: `elsewhere-${stamp}`, headSha: sha("c"), recentShas: [] };
  const answer = await post(
    payload(stamp, 1, RESUMED, {
      contentHash: `sha256:${createHash("sha256").update(plain).digest("hex")}`,
      transcript: gzipSync(plain).toString("base64"),
      git: there,
    }),
    key,
  );
  assert.equal(answer.statusCode, 200);
  const row = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: stamp } });
  assert.equal(row.branch, there.branch);
});

test("a resume refused a place in line follows the checkout, and says so", { skip: !database }, async () => {
  const stamp = `refused-${Date.now()}`;
  const key = await ownKey("refused");
  const ids = Array.from({ length: 24 }, (_, index) => `${stamp}-${index}`);
  const before = [call(WORKED, "Edit", EDIT)];
  const home = { remote: REPO, branch: `home-${stamp}`, headSha: sha("b"), recentShas: [] };
  for (const id of ids) await post(payload(id, 1, WORKED, { ...recorded(before), git: home }), key);

  warnings.length = 0;
  const elsewhere = { remote: REPO, branch: `elsewhere-${stamp}`, headSha: sha("c"), recentShas: [] };
  const after = recorded([...before, call(RESUMED, "Edit", EDIT)]);
  const answers = await Promise.all(ids.map((id) => post(payload(id, 1, RESUMED, { ...after, git: elsewhere }), key)));

  assert.deepEqual([...new Set(answers.map((answer) => answer.statusCode))], [200]);
  const rows = await prisma.session.findMany({ where: { userId, claudeSessionId: { in: ids } } });
  assert.equal(rows.filter((row) => row.branch === elsewhere.branch).length, ids.length);
  assert.ok(warnings.length > 0, "some were refused");
});

/** Long enough that the event loop turns between records: inflating hands them over a chunk at a time. */
const HELD_UP = `echo held-up ${"a ".repeat(8_000)}`;

/**
 * Makes each parse of a record of `HELD_UP` take `ms`, and returns what undoes it. How long a
 * scan takes has to hold whichever parser is locked, and what is slow in one is fixed in the next.
 */
function parsingSlowly(ms: number): () => void {
  const parse = JSON.parse;
  JSON.parse = (text: string, reviver?: (key: string, value: unknown) => unknown) => {
    if (typeof text === "string" && text.includes("held-up")) {
      const until = performance.now() + ms;
      while (performance.now() < until);
    }
    return parse(text, reviver);
  };
  return () => {
    JSON.parse = parse;
  };
}

test("a scan that will not finish costs nobody their answer", { skip: !database }, async (t) => {
  const stamp = `slow-${Date.now()}`;
  const key = await ownKey("slow");
  const before = [call(WORKED, "Edit", EDIT)];
  const home = { remote: REPO, branch: `home-${stamp}`, headSha: sha("b"), recentShas: [] };
  const elsewhere = { remote: REPO, branch: `elsewhere-${stamp}`, headSha: sha("c"), recentShas: [] };
  for (const id of ["slow", "behind"]) {
    await post(payload(`${stamp}-${id}`, 1, WORKED, { ...recorded(before), git: home }), key);
  }

  // Far more records than the time budget covers.
  t.after(parsingSlowly(50));
  const slowly = recorded(Array.from({ length: 150 }, () => call(RESUMED, "Bash", { command: HELD_UP })));
  const slow = post(payload(`${stamp}-slow`, 1, RESUMED, { ...slowly, git: elsewhere }), key);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const started = performance.now();
  const behind = await post(
    payload(`${stamp}-behind`, 1, RESUMED, { ...recorded([...before, call(RESUMED, "Read", { file_path: "a.ts" })]), git: elsewhere }),
    key,
  );
  const waited = performance.now() - started;
  await slow;

  assert.equal(behind.statusCode, 200);
  assert.ok(waited < 9000, `an upload behind it waited ${Math.round(waited)}ms, and the client gives up at 10 s`);
  const row = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: `${stamp}-slow` } });
  assert.equal(row.branch, elsewhere.branch, "what ran out of time has not said it only looked");
});

test("an upload waiting on its scan does not undo one that landed meanwhile", { skip: !database }, async (t) => {
  const looks = Array.from({ length: 120 }, () => call(RESUMED, "Bash", { command: HELD_UP }));
  const before = [call(WORKED, "Edit", EDIT)];
  const later = "2026-08-21T10:00:00.000Z";
  const mark = { sha: sha("d"), records: 2 };
  const key = await ownKey("race");

  // The upload that waits is the older one, then the newer: time decides the row, either way.
  for (const waitingIsNewer of [false, true]) {
    const stamp = `race-${waitingIsNewer}-${Date.now()}`;
    const git = (branch: string, char: string) => ({ remote: REPO, branch, headSha: sha(char), recentShas: [] });
    const home = git(`home-${stamp}`, "b");
    await post(payload(stamp, 1, WORKED, { ...recorded(before), git: home }), key);

    // Short holds: the upload behind the scan needs dozens of turns of the event loop, each as
    // long as one hold, and has to land well inside the scan.
    const fullSpeed = parsingSlowly(10);
    t.after(fullSpeed);
    const scanned = recorded([...before, ...looks, ...(waitingIsNewer ? [call(later, "Read", { file_path: "a.ts" })] : [])]);
    const waiting = post(
      payload(stamp, 1, waitingIsNewer ? later : RESUMED, { ...scanned, git: git(`scan-${stamp}`, "c") }),
      key,
    );
    await new Promise((resolve) => setTimeout(resolve, 200));

    // A commit where a hook runs: a mark, so nothing to scan.
    const landed = recorded([...before, call(WORKED, "Read", { file_path: "c.ts" })]);
    const moved = git(`moved-${stamp}`, "d");
    const answer = await post(
      payload(stamp, 1, waitingIsNewer ? RESUMED : later, { ...landed, git: moved, commits: [mark] }),
      key,
    );
    assert.equal(answer.statusCode, 200);
    const meanwhile = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: stamp } });
    assert.equal(meanwhile.contentHash, landed.contentHash, "it landed while the other still scanned");
    // Held to its end, a scan on a busy machine runs out of `MAX_SCAN_MS`, and that is another story.
    fullSpeed();
    await waiting;

    const row = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: stamp } });
    assert.equal(row.branch, moved.branch);
    assert.equal(row.headSha, moved.headSha);
    assert.deepEqual(row.commits, [mark]);
    assert.equal(row.contentHash, waitingIsNewer ? scanned.contentHash : landed.contentHash);
    assert.equal(row.endedAt.toISOString(), later);

    const kept = await readdir(dirname(row.rawPath));
    assert.deepEqual(kept.filter((name) => name.startsWith(stamp)), [basename(row.rawPath)], "no transcript is left behind");
  }
});

test("a new mark moves a session whatever the transcript added", { skip: !database }, async () => {
  const old = { sha: sha("b"), records: 1 };
  const fresh = { sha: sha("c"), records: 2 };
  const { row, elsewhere, prNumber } = await resume("mark", "Read", { file_path: "a.ts" }, {
    before: [old],
    after: [old, fresh],
  });
  assert.equal(row.branch, elsewhere);
  assert.equal(row.headSha, sha("c"));
  assert.deepEqual(row.commits, [old, fresh]);
  assert.equal(await jobsFor(prNumber), 1);
});

test("a session left on a detached HEAD comes back with its next upload", { skip: !database }, async () => {
  const { row, elsewhere } = await resume("rebase", "Read", { file_path: "a.ts" }, {}, "HEAD");
  assert.equal(row.branch, elsewhere);
});

test("the head follows a session on its own branch", { skip: !database }, async () => {
  const stamp = `own-${Date.now()}`;
  const before = [call(WORKED, "Edit", EDIT)];
  const git = { remote: REPO, branch: stamp, headSha: sha("b"), recentShas: [sha("b")] };
  await post(payload(stamp, 1, WORKED, { ...recorded(before), git }));

  const after = recorded([...before, call(RESUMED, "Read", { file_path: "a.ts" })]);
  const moved = { ...git, headSha: sha("c"), recentShas: [sha("c"), sha("b")] };
  await post(payload(stamp, 1, RESUMED, { ...after, git: moved }));

  const row = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: stamp } });
  assert.equal(row.branch, stamp);
  assert.equal(row.headSha, sha("c"));
  assert.deepEqual(row.recentShas, [sha("c"), sha("b")]);
});

test("a client that lost its marks costs the session none of them", { skip: !database }, async () => {
  const stamp = `lost-${Date.now()}`;
  const old = { sha: sha("b"), records: 1 };
  const before = recorded([call(WORKED, "Edit", EDIT)]);
  const git = { remote: REPO, branch: stamp, headSha: sha("b"), recentShas: [sha("b")] };
  await post(payload(stamp, 1, WORKED, { ...before, git, commits: [old] }));
  const read = () => prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: stamp } });

  // Byte-identical, no marks, from wherever the checkout is now.
  const there = { remote: REPO, branch: `${stamp}-there`, headSha: sha("c"), recentShas: [sha("c")] };
  await post(payload(stamp, 1, WORKED, { ...before, git: there }));
  assert.equal((await read()).branch, stamp);
  assert.deepEqual((await read()).commits, [old]);

  // Grown, no marks.
  const records = [call(WORKED, "Edit", EDIT), call(RESUMED, "Edit", EDIT)];
  await post(payload(stamp, 1, RESUMED, { ...recorded(records), git: there }));
  assert.deepEqual((await read()).commits, [old]);

  // Grown again, with the one mark made since: the earlier one stays ahead of it.
  const fresh = { sha: sha("d"), records: 3 };
  const later = "2026-08-22T09:00:00.000Z";
  records.push(call(later, "Edit", EDIT));
  await post(payload(stamp, 1, later, { ...recorded(records), git: there, commits: [fresh] }));
  assert.deepEqual((await read()).commits, [old, fresh]);
});

test("a mark survives on an upload too old to replace the transcript", { skip: !database }, async () => {
  const stamp = `kept-${Date.now()}`;
  const branch = stamp;
  const prNumber = 990_000 + (Date.now() % 1000);
  const big = [call(WORKED, "Edit", { ...EDIT, new_string: "x".repeat(2000) })];
  await post(payload(stamp, 1, WORKED, { ...recorded(big), git: { remote: REPO, branch: "main", headSha: sha("a"), recentShas: [] } }));
  const stored = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: stamp } });
  await openPr(prNumber, branch);

  // The same transcript redacted differently by a newer client: shorter, same last
  // record, so it does not win, and the commit it reports is news all the same.
  const shorter = [call(WORKED, "Edit", { ...EDIT, new_string: "[REDACTED]" })];
  const mark = { sha: sha("d"), records: 1 };
  const git = { remote: REPO, branch, headSha: sha("d"), recentShas: [sha("d")] };
  const answer = await post(payload(stamp, 1, WORKED, { ...recorded(shorter), git, commits: [mark] }));
  assert.equal(answer.json().deduplicated, true);

  const row = await prisma.session.findFirstOrThrow({ where: { userId, claudeSessionId: stamp } });
  assert.equal(row.contentHash, stored.contentHash);
  assert.equal(row.branch, branch);
  assert.deepEqual(row.commits, [mark]);
  assert.equal(await jobsFor(prNumber), 1);
});

test("a closed pull request is not woken by a session upload", { skip: !database }, async () => {
  const stamp = Date.now() + 1;
  const branch = `closed-${stamp}`;
  const prNumber = 910_000 + (stamp % 1000);
  const git = { remote: REPO, branch, headSha: sha("a"), recentShas: [] };
  await openPr(prNumber, branch);
  await prisma.prState.update({
    where: { repoFullName_prNumber: { repoFullName: REPO, prNumber } },
    data: { state: "merged" },
  });

  await post(payload(`closed-${stamp}`, 15, "2026-08-20T10:00:00Z", { git }));

  const jobs = await prisma.job.findMany({ where: { kind: "analyze_pr" } });
  assert.equal(
    jobs.some((job) => (job.payload as { prNumber?: number } | null)?.prNumber === prNumber),
    false,
  );
});

test("a newer version wins on time, and size only settles a tie", () => {
  const older = { endedAt: new Date("2026-08-20T10:00:00Z"), sizeBytes: 100 };
  const newer = { endedAt: new Date("2026-08-20T11:00:00Z"), sizeBytes: 200 };

  assert.equal(supersedes(newer, older), true);
  assert.equal(supersedes(older, newer), false);

  // A session can grow without its last timestamp moving, so equal time falls
  // through to size — and a shorter transcript at the same time is the stale one.
  const same = { endedAt: older.endedAt, sizeBytes: 140 };
  assert.equal(supersedes(same, older), true);
  assert.equal(supersedes(older, same), false);
  assert.equal(supersedes(older, older), true, "an identical pair is not a rollback");
});

test("the candidate digest ignores order and notices wording", () => {
  const candidate = (over: Partial<Candidate> = {}): Candidate => ({
    category: "known_gap",
    filePath: "/repo/a.ts",
    uuid: "u1",
    toolUseId: "t1",
    recordIndex: 3,
    weight: 0.5,
    detail: "left for later",
    ...over,
  });

  const a = candidate();
  const b = candidate({ uuid: "u2", recordIndex: 9, detail: "and this too" });

  assert.equal(candidateDigest([a, b]), candidateDigest([b, a]));
  assert.notEqual(candidateDigest([a]), candidateDigest([a, b]));
  // Stage 1 and stage 2 read `detail`, so a reworded candidate is a new one.
  assert.notEqual(candidateDigest([a]), candidateDigest([candidate({ detail: "reworded" })]));
  assert.equal(prCandidateDigest(["x", "y"]), prCandidateDigest(["y", "x"]));
});

test("reuses the last verdict only when nothing that fed it moved", {
  skip: !database,
}, async () => {
  const prNumber = Math.floor(Math.random() * 1_000_000);
  const payloadFor = {
    repoFullName: REPO,
    prNumber,
    prHeadSha: sha("d"),
    installationId: 1,
    branch: "main",
    prCreatedAt: "2026-08-20T09:00:00Z",
    prTitle: "Reuse the last verdict",
  };

  const hashes = ["sha256:aa", "sha256:bb"];
  const digest = prCandidateDigest(hashes);
  const sessions = hashes.map((candidateHash) => ({ candidateHash }));

  // Nothing was ever analysed for this pull request.
  assert.equal(await reusableAnalysis(payloadFor, sessions), undefined);

  await prisma.analysis.create({
    data: {
      repoFullName: REPO,
      prNumber,
      prHeadSha: sha("d"),
      sessionIds: [],
      candidateHash: digest,
      stage: "pro",
      outcome: "published",
      signals: [{ category: "known_gap", files: [], title: "t", body: "b" }],
    },
  });

  const reused = await reusableAnalysis(payloadFor, sessions);
  assert.equal(reused?.candidateHash, digest);

  // A push with the same transcripts: stage 2 reads the diff, so it must run again.
  assert.equal(await reusableAnalysis({ ...payloadFor, prHeadSha: sha("e") }, sessions), undefined);

  // One session's heuristics moved: there is new work, so it must run again.
  const moved = [{ candidateHash: "sha256:aa" }, { candidateHash: "sha256:cc" }];
  assert.equal(await reusableAnalysis(payloadFor, moved), undefined);

  // A session whose stage 0 has not run yet cannot vouch for anything.
  const pending = [{ candidateHash: "sha256:aa" }, { candidateHash: null }];
  assert.equal(await reusableAnalysis(payloadFor, pending), undefined);

  await prisma.analysis.deleteMany({ where: { repoFullName: REPO, prNumber } });
});

test("a re-uploaded session gets its stage 0 back before the reuse check", {
  skip: !database,
}, async () => {
  const noop = { info: () => undefined, error: () => undefined } as unknown as Parameters<
    typeof backfillDigests
  >[1];

  assert.equal((await post(payload("sess-backfill", 3, "2026-08-20T10:00:00Z"))).statusCode, 201);
  const [row] = await prisma.session.findMany({ where: { userId, claudeSessionId: "sess-backfill" } });
  assert.equal(row!.candidateHash, null);

  await backfillDigests([row!], noop);
  // Three user lines are too short for any detector: an empty but known digest.
  assert.equal(row!.candidateHash, candidateDigest([]));
  assert.deepEqual(row!.candidates, []);
  const stored = await prisma.session.findUnique({ where: { id: row!.id } });
  assert.equal(stored?.candidateHash, candidateDigest([]));

  // The upload that grows the session clears it again, and the next run refills it.
  assert.equal((await post(payload("sess-backfill", 5, "2026-08-20T11:00:00Z"))).statusCode, 200);
  const [grown] = await prisma.session.findMany({ where: { userId, claudeSessionId: "sess-backfill" } });
  assert.equal(grown!.candidateHash, null);
  await backfillDigests([grown!], noop);
  assert.equal(grown!.candidateHash, candidateDigest([]));
});
