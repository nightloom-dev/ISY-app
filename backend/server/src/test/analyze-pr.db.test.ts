import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { gzipSync } from "node:zlib";
import type { Octokit } from "@octokit/rest";
import * as parser from "isy/parser";
import { PLANS } from "../account.js";
import { reposOf } from "../auth.js";
import { prisma } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";
import type { LlmProvider } from "../llm.js";
import { analyzePr, runJob } from "../queue.js";
import { cachedView, reportKey } from "../report-cache.js";
import { loadReportView } from "../routes/reports.js";
import { storeTranscript } from "../storage.js";
import { randomId } from "../tokens.js";
import type { AnalyzePrPayload } from "../webhooks.js";

const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

// The stages read the model id from the environment and have no default: the
// provider is a stub, so any id will do. The rest keeps a run off the disk and
// off GitHub's code search.
process.env.ISY_MODEL_TRIAGE = "test/triage-model";
process.env.ISY_MODEL_DEEP = "test/deep-model";
process.env.ISY_LLM_LOG = "0";
process.env.ISY_CONTEXT = "0";
process.env.PUBLIC_BASE_URL = "https://isy.test";
const dataDir = await mkdtemp(join(tmpdir(), "isy-analyze-pr-"));
process.env.ISY_DATA_DIR = dataDir;

const REPO = "analyze-pr-db-test/app";
const NOW = "2026-10-30T12:00:00.000Z";
const log = { info() {}, warn() {}, error() {} } as never;

function record(index: number, role: string, content: unknown[]): string {
  return JSON.stringify({
    type: role,
    uuid: `uuid-${index}`,
    parentUuid: index === 0 ? null : `uuid-${index - 1}`,
    sessionId: "session-1",
    timestamp: new Date(Date.UTC(2026, 9, 30, 11, index)).toISOString(),
    message: { role, content },
  });
}

const tool = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });
const EDIT = tool("tool-1", "Edit", { file_path: "src/pay.ts", old_string: "a", new_string: "b" });

/** What the sweep takes as a session opens: the first prompt and nothing else. */
const snapshot = () => record(0, "user", [{ type: "text", text: "add a retry" }]);
/** Read and answered; the code under review came from somewhere else. */
const readOnly = () => record(0, "assistant", [tool("tool-1", "Read", { file_path: "src/pay.ts" })]);
/** Too short for stage 0's volume gate: real work with no candidates. */
const edited = () => record(0, "assistant", [EDIT]);
/** One edit and one new dependency, long enough for stage 0 to have a candidate. */
function risky(): string {
  const lines = [
    record(0, "assistant", [EDIT]),
    record(1, "assistant", [tool("tool-2", "Bash", { command: "npm install left-pad" })]),
    record(2, "assistant", [tool("tool-3", "Glob", { pattern: "*" })]),
  ];
  for (let index = 3; index < 25; index += 1) {
    lines.push(record(index, "assistant", [{ type: "text", text: `step ${index}` }]));
  }
  return lines.join("\n");
}

/** GitHub as one installation sees it. A pull request's comment id is its number. */
const comments = new Map<number, string>();
/** With none, every session in here joins by its branch. */
let prCommits: string[] = [];
const github = {
  paginate: async (method: (params: unknown) => Promise<{ data: unknown }>, params: unknown) =>
    (await method(params)).data,
  rest: {
    pulls: {
      listCommits: async () => ({ data: prCommits.map((sha) => ({ sha })) }),
      get: async () => ({ data: "diff --git a/src/pay.ts b/src/pay.ts" }),
    },
    repos: {
      checkCollaborator: async () => ({ status: 204 }),
      getContent: async () => {
        throw Object.assign(new Error("HTTP 404"), { status: 404 });
      },
    },
    issues: {
      listComments: async () => ({ data: [] }),
      createComment: async ({ issue_number, body }: { issue_number: number; body: string }) => {
        comments.set(issue_number, body);
        return { data: { id: issue_number } };
      },
      updateComment: async ({ comment_id, body }: { comment_id: number; body: string }) => {
        comments.set(comment_id, body);
      },
    },
  },
} as unknown as Octokit;

/** A run that gets past every free exit and reaches the model fails its test. */
const notCalled: LlmProvider = {
  async complete() {
    throw new Error("the run called the model");
  },
};
const declining: LlmProvider = {
  async complete() {
    return {
      json: { worth_deep_analysis: false, reason: "routine work", likely_categories: [] },
      tokensIn: 1200,
      tokensOut: 40,
      costUsd: 0.0001,
    };
  },
};

/** The answer a spent account gets: final on the first attempt. */
const refused: LlmProvider = {
  async complete() {
    throw Object.assign(new Error("llm request failed: 402"), { status: 402 });
  },
};
const publishing: LlmProvider = {
  async complete(request) {
    const triage = request.model === process.env.ISY_MODEL_TRIAGE;
    return {
      json: triage
        ? {
            worth_deep_analysis: true,
            reason: "a package landed with no sign it was needed",
            likely_categories: ["external_dependency"],
          }
        : {
            signals: [
              {
                category: "external_dependency",
                severity: "high",
                confidence: 0.85,
                title: "left-pad added mid-session",
                body: "A padding helper was installed for one call site.",
                files: ["package.json"],
                diffLine: null,
                anchor: { sessionId: "session-1", i: 1, kind: "tool_use" },
                survivedToDiff: true,
              },
            ],
          },
      tokensIn: 1200,
      tokensOut: 40,
      costUsd: 0.0001,
    };
  },
};

let lastPr = 0;
function pullRequest(): AnalyzePrPayload {
  lastPr += 1;
  return {
    repoFullName: REPO,
    prNumber: lastPr,
    prHeadSha: String(lastPr).padStart(40, "a"),
    installationId: 1,
    branch: `feat/${lastPr}`,
    prTitle: "a change",
    prCreatedAt: NOW,
    forkAuthor: null,
  };
}

const run = (payload: AnalyzePrPayload, llm: LlmProvider = notCalled, attempts = 1) =>
  analyzePr(payload, attempts, log, async () => github, llm);

/** The columns `routes/sessions.ts` writes, an upload replacing its earlier version. */
async function upload(
  userId: string,
  claudeSessionId: string,
  payload: AnalyzePrPayload,
  transcript: string,
  headSha = "b".repeat(40),
) {
  const raw = gzipSync(transcript);
  const digest = createHash("sha256").update(raw).digest("hex");
  const identity = { userId, claudeSessionId };
  const version = {
    contentHash: `sha256:${digest}`,
    rawPath: await storeTranscript(userId, claudeSessionId, digest, raw),
    sizeBytes: raw.length,
    candidates: Prisma.DbNull,
    candidateHash: null,
    hasFileEdits: null,
  };
  return prisma.session.upsert({
    where: { userId_claudeSessionId: identity },
    update: version,
    create: {
      ...identity,
      ...version,
      agent: "claude",
      repoFullName: REPO,
      branch: payload.branch,
      headSha,
      recentShas: [],
      startedAt: new Date(NOW),
      endedAt: new Date(NOW),
    },
  });
}

const latestRow = (payload: AnalyzePrPayload) =>
  prisma.analysis.findFirstOrThrow({
    where: { repoFullName: REPO, prNumber: payload.prNumber },
    orderBy: { createdAt: "desc" },
  });

/** The count in the comment, held against the sessions the report it links to names. */
async function reportBehind(payload: AnalyzePrPayload) {
  const body = comments.get(payload.prNumber) ?? "";
  const id = /\/r\/([^)\s]+)\)/.exec(body)?.[1];
  assert.ok(id, `no report link in: ${body}`);
  const report = await loadReportView(id);
  assert.ok(report);
  const count = /(\d+) sessions? (?:analysed|matched)/.exec(body)?.[1] ?? "0";
  assert.equal(report.view.sessions.length, Number(count), body);
  return report.view;
}

const PEOPLE = ["author", "teammate", "spent"] as const;
const users = database
  ? await Promise.all(
      PEOPLE.map((name, index) =>
        prisma.user.upsert({
          where: { githubId: -201 - index },
          create: {
            githubId: -201 - index,
            githubLogin: `analyze-pr-db-test-${name}`,
            plan: name === "spent" ? "free" : "pro",
          },
          update: {},
        }),
      ),
    )
  : [];
const [author, teammate, spent] = users as [
  (typeof users)[number],
  (typeof users)[number],
  (typeof users)[number],
];

async function clean(): Promise<void> {
  await prisma.analysis.deleteMany({ where: { repoFullName: REPO } });
  await prisma.prComment.deleteMany({ where: { repoFullName: REPO } });
  await prisma.session.deleteMany({ where: { repoFullName: REPO } });
}

if (database) await clean();
after(async () => {
  if (database) {
    await clean();
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
  }
  await rm(dataDir, { recursive: true, force: true });
});

test("a session that edited nothing is not counted, named or billed on the first run", { skip: !database }, async () => {
  const payload = pullRequest();
  const editor = await upload(author.id, "first-run-editor", payload, edited());
  await upload(teammate.id, "first-run-reader", payload, readOnly());

  await run(payload);

  const row = await latestRow(payload);
  assert.equal(row.outcome, "silent");
  assert.deepEqual(row.sessionIds, [editor.id]);
  assert.match(comments.get(payload.prNumber) ?? "", /1 session analysed/);
  // Read, and nothing found: this one is clean.
  const view = await reportBehind(payload);
  assert.equal(view.friction?.score, 1);
  assert.equal(view.noVerdict, null);
  // A recorded id puts the repository's runs on its author's meter.
  assert.deepEqual(await reposOf([teammate.id]), []);
});

test("a session that only read at the pull request's head does not shut out the one on its branch", { skip: !database }, async (t) => {
  t.after(() => {
    prCommits = [];
  });
  const payload = pullRequest();
  prCommits = ["c".repeat(40)];
  const editor = await upload(author.id, "sha-hit-editor", payload, edited(), "d".repeat(40));
  await upload(teammate.id, "sha-hit-reader", payload, readOnly(), prCommits[0]);

  await run(payload);

  const row = await latestRow(payload);
  assert.deepEqual(row.sessionIds, [editor.id]);
  assert.match(comments.get(payload.prNumber) ?? "", /nothing to note[^]*1 session analysed/);
  const view = await reportBehind(payload);
  assert.equal(view.noVerdict, null);
  assert.equal(view.friction?.score, 1);
  assert.deepEqual(await reposOf([teammate.id]), []);
});

test("a session that only read at a new head leaves the findings standing", { skip: !database }, async (t) => {
  t.after(() => {
    prCommits = [];
  });
  const payload = pullRequest();
  const editor = await upload(author.id, "new-head-editor", payload, risky(), "d".repeat(40));
  await run(payload, publishing);
  assert.equal((await latestRow(payload)).outcome, "published");

  prCommits = ["e".repeat(40)];
  await upload(teammate.id, "new-head-reader", payload, readOnly(), prCommits[0]);
  await run({ ...payload, prHeadSha: prCommits[0]! }, publishing);

  const row = await latestRow(payload);
  assert.deepEqual(row.sessionIds, [editor.id]);
  assert.equal(row.outcome, "published");
  const body = comments.get(payload.prNumber) ?? "";
  assert.match(body, /left-pad/);
  assert.doesNotMatch(body, /no matching sessions/);
});

test("a snapshot with nothing in it yet does not read as clean, and the real upload still gets its verdict", { skip: !database }, async () => {
  const payload = pullRequest();
  const session = await upload(author.id, "snapshot", payload, snapshot());

  await run(payload);

  assert.equal(comments.get(payload.prNumber), undefined);
  const first = await latestRow(payload);
  assert.equal(first.outcome, "silent");
  assert.deepEqual(first.sessionIds, []);
  const behind = await loadReportView(first.id);
  assert.equal(behind?.view.friction, null);
  assert.equal(behind?.view.noVerdict, "no_sessions");

  await upload(author.id, "snapshot", payload, edited());
  await run(payload);

  assert.deepEqual((await latestRow(payload)).sessionIds, [session.id]);
  assert.match(comments.get(payload.prNumber) ?? "", /nothing to note[^]*1 session analysed/);
});

test("a session that edited nothing does not disturb a verdict that stands", { skip: !database }, async () => {
  const payload = pullRequest();
  const editor = await upload(author.id, "reused-editor", payload, risky());
  await run(payload, declining);
  await reportBehind(payload);

  await upload(teammate.id, "reused-reader", payload, readOnly());
  await run(payload);

  const row = await latestRow(payload);
  assert.equal(row.outcome, "reused");
  assert.deepEqual(row.sessionIds, [editor.id]);
});

test("a session that edited nothing lends its author's plan to nobody", { skip: !database }, async () => {
  const payload = pullRequest();
  const editor = await upload(spent.id, "limit-editor", payload, risky());
  await upload(teammate.id, "limit-reader", payload, readOnly());
  await prisma.analysis.create({
    data: {
      id: randomId(),
      repoFullName: REPO,
      prNumber: 0,
      prHeadSha: payload.prHeadSha,
      sessionIds: [editor.id],
      stage: "deep",
      outcome: "silent",
      signals: [],
      tokensIn: 1000,
      charged: PLANS.free.analyses,
    },
  });

  await run(payload);

  const row = await latestRow(payload);
  assert.equal(row.outcome, "over_limit");
  assert.deepEqual(row.sessionIds, [editor.id]);
  assert.equal(comments.get(payload.prNumber), undefined);
  // Nothing was read: the history screen links here, and this is no clean run.
  const behind = await loadReportView(row.id);
  assert.equal(behind?.view.friction, null);
  assert.equal(behind?.view.noVerdict, "over_limit");
  assert.equal(behind?.view.sessions.length, 1);
});

test("a failed run names the sessions its comment counts, and stays off the bill", { skip: !database }, async () => {
  const payload = pullRequest();
  const sessions = [
    await upload(author.id, "failed-one", payload, risky()),
    await upload(author.id, "failed-two", payload, risky()),
    await upload(teammate.id, "failed-three", payload, risky()),
  ];

  await assert.rejects(run(payload, refused), /402/);

  const row = await latestRow(payload);
  assert.equal(row.outcome, "error");
  assert.deepEqual(new Set(row.sessionIds), new Set(sessions.map((session) => session.id)));
  // `billing.ts:PAID` sums only rows that read something.
  assert.equal(row.tokensIn, null);
  const body = comments.get(payload.prNumber) ?? "";
  assert.match(body, /could not finish/);
  assert.match(body, /3 sessions matched/);
  const view = await reportBehind(payload);
  // The page behind that comment agrees with it: failed, and no verdict.
  assert.equal(view.friction, null);
  assert.equal(view.noVerdict, "error");
});

test("a failed run puts nothing on its author's meter, and a run that cost something does", { skip: !database }, async () => {
  await clean();
  const payload = pullRequest();
  const session = await upload(author.id, "meter", payload, risky());

  await assert.rejects(run(payload, refused), /402/);
  assert.equal((await latestRow(payload)).sessionIds.length, 1);
  assert.deepEqual(await reposOf([author.id]), []);

  // The other way a row ends up failed: it paid, and only its comment did not get written.
  await prisma.analysis.create({
    data: {
      id: randomId(),
      repoFullName: REPO,
      prNumber: payload.prNumber,
      prHeadSha: payload.prHeadSha,
      sessionIds: [session.id],
      stage: "deep",
      outcome: "error",
      tokensIn: 100,
      signals: [],
    },
  });
  assert.deepEqual(await reposOf([author.id]), [REPO]);
});

test("only the last of a run's attempts closes it as failed", { skip: !database }, async () => {
  const payload = pullRequest();
  const session = await upload(author.id, "flaky", payload, risky());
  const flaky: LlmProvider = {
    async complete() {
      throw Object.assign(new Error("llm request failed: 503"), { status: 503 });
    },
  };

  await assert.rejects(run(payload, flaky, 1), /503/);
  assert.equal(await prisma.analysis.count({ where: { repoFullName: REPO, prNumber: payload.prNumber } }), 0);
  assert.match(comments.get(payload.prNumber) ?? "", /in progress/i);

  await assert.rejects(run(payload, flaky, 4), /503/);
  assert.deepEqual((await latestRow(payload)).sessionIds, [session.id]);
  assert.match(comments.get(payload.prNumber) ?? "", /could not finish/);
});

test("a run that could read no transcript failed: it did not find the pull request clean", { skip: !database }, async () => {
  const payload = pullRequest();
  const session = await upload(author.id, "gone", payload, edited());
  await prisma.session.update({ where: { id: session.id }, data: { rawPath: join(dataDir, "gone.jsonl.gz") } });

  // No retry to wait out: it would read the same missing file.
  await run(payload);

  const row = await latestRow(payload);
  assert.equal(row.outcome, "error");
  assert.deepEqual(row.sessionIds, [session.id]);
  const body = comments.get(payload.prNumber) ?? "";
  assert.match(body, /could not finish/);
  assert.doesNotMatch(body, /nothing to note/);
  const view = await reportBehind(payload);
  assert.equal(view.friction, null);
  assert.equal(view.noVerdict, "error");
});

/** Stage 0 as an older parser answered it, which the transcript no longer bears out. */
const answeredBefore = {
  candidateHash: "older",
  candidates: [{ kind: "new_dependency", category: "external_dependency", score: 0.9, file: "package.json", i: 1, weight: 1 }],
  hasFileEdits: true,
};

test("sessions read and found to have edited nothing are no failed run: the comment they opened closes", { skip: !database }, async () => {
  const payload = pullRequest();
  const session = await upload(author.id, "stale-answer", payload, readOnly());
  await prisma.session.update({ where: { id: session.id }, data: answeredBefore });

  await run(payload);

  const row = await latestRow(payload);
  assert.equal(row.outcome, "silent");
  assert.deepEqual(row.sessionIds, []);
  const body = comments.get(payload.prNumber) ?? "";
  assert.match(body, /nothing to note/);
  assert.doesNotMatch(body, /in progress|could not finish/i);
  assert.equal((await reportBehind(payload)).noVerdict, "no_sessions");

  // Stored as editing nothing now, so the next run has no session and the same comment.
  await run(payload);
  assert.equal(comments.get(payload.prNumber), body);
});

test("a lost transcript beside one that edited nothing may be the one that did the work", { skip: !database }, async () => {
  const payload = pullRequest();
  const read = await upload(author.id, "stale-beside-lost", payload, readOnly());
  await prisma.session.update({ where: { id: read.id }, data: answeredBefore });
  const lost = await upload(teammate.id, "lost-beside-stale", payload, edited());
  await prisma.session.update({ where: { id: lost.id }, data: { rawPath: join(dataDir, "lost-beside.jsonl.gz") } });

  await run(payload);

  assert.equal((await latestRow(payload)).outcome, "error");
  assert.match(comments.get(payload.prNumber) ?? "", /could not finish/);
});

test("one lost transcript of two: the comment counts the session that was read", { skip: !database }, async () => {
  const payload = pullRequest();
  const read = await upload(author.id, "kept", payload, edited());
  const lost = await upload(teammate.id, "lost", payload, edited());
  await prisma.session.update({ where: { id: lost.id }, data: { rawPath: join(dataDir, "lost.jsonl.gz") } });

  await run(payload);

  assert.deepEqual((await latestRow(payload)).sessionIds, [read.id]);
  assert.match(comments.get(payload.prNumber) ?? "", /nothing to note[^]*1 session analysed/);
  await reportBehind(payload);
});

test("a published run counts what its report names", { skip: !database }, async () => {
  const payload = pullRequest();
  await upload(author.id, "published-one", payload, risky());
  await upload(teammate.id, "published-two", payload, risky());

  await run(payload, publishing);

  assert.equal((await latestRow(payload)).outcome, "published");
  assert.match(comments.get(payload.prNumber) ?? "", /2 sessions analysed/);
  const view = await reportBehind(payload);
  assert.ok((view.friction?.score ?? 0) >= 5);
  assert.equal(view.noVerdict, null);
});

// The comment of a quiet run links its report as well, and the first reader of a
// big session's report waited seconds for the masking (`storage.ts:readTranscript`).
test("the worker builds a quiet run's report before anyone follows its link", { skip: !database }, async (t) => {
  const payload = pullRequest();
  await upload(author.id, "quiet-one", payload, edited());
  const job = await prisma.job.create({
    // Claimed, as `claimJob` leaves it, so no other test's worker takes it.
    data: { kind: "analyze_pr", payload: { ...payload }, status: "running", lockedAt: new Date(), attempts: 1 },
  });
  t.after(() => prisma.job.deleteMany({ where: { id: job.id } }));

  await runJob(job, log, async () => github, notCalled);

  const row = await latestRow(payload);
  assert.equal(row.outcome, "silent");
  assert.match(comments.get(payload.prNumber) ?? "", new RegExp(`/r/${row.id}\\)`));
  assert.equal((await prisma.job.findUniqueOrThrow({ where: { id: job.id } })).status, "done");
  const sessions = await prisma.session.findMany({
    where: { id: { in: row.sessionIds } },
    select: { id: true, updatedAt: true },
  });
  assert.equal(cachedView(reportKey(row.id, sessions))?.sessions.length, 1);
});

test("findings stand on a row that failed after them, writing its comment", { skip: !database }, async () => {
  const payload = pullRequest();
  const session = await upload(author.id, "comment-failed", payload, risky());
  await run(payload, publishing);
  const { signals } = await latestRow(payload);

  const flipped = await prisma.analysis.create({
    data: {
      id: randomId(),
      repoFullName: REPO,
      prNumber: payload.prNumber,
      prHeadSha: payload.prHeadSha,
      sessionIds: [session.id],
      stage: "pro",
      outcome: "error",
      signals: signals as Prisma.InputJsonValue,
    },
  });

  const report = await loadReportView(flipped.id);
  assert.equal(report?.view.noVerdict, null);
  assert.ok((report?.view.friction?.score ?? 0) >= 5);
});

test("a pull request left with no session says so, and names none", { skip: !database }, async () => {
  const payload = pullRequest();
  const session = await upload(author.id, "force-pushed", payload, risky());
  await run(payload, publishing);

  await prisma.session.update({ where: { id: session.id }, data: { branch: "elsewhere" } });
  await run(payload);

  assert.deepEqual((await latestRow(payload)).sessionIds, []);
  const body = comments.get(payload.prNumber) ?? "";
  assert.match(body, /no matching sessions/);
  const view = await reportBehind(payload);
  assert.equal(view.friction, null);
  assert.equal(view.noVerdict, "no_sessions");
});

test("a run whose worker died has no verdict either", { skip: !database }, async () => {
  const payload = pullRequest();
  const row = await prisma.analysis.create({
    data: {
      id: randomId(),
      repoFullName: REPO,
      prNumber: payload.prNumber,
      prHeadSha: payload.prHeadSha,
      sessionIds: [],
      stage: "heuristics",
      outcome: "error",
      signals: [],
    },
  });

  const report = await loadReportView(row.id);
  assert.equal(report?.view.friction, null);
  assert.equal(report?.view.noVerdict, "error");
});

// `STRUCTURES` came with the parser's bounds. The parser before them dies on this
// transcript and takes the process with it: 1.3 KB of gzip, from any key.
test("a stranger's small transcript costs neither the run nor its page the process", { skip: !database || !("STRUCTURES" in parser) }, async () => {
  const payload = pullRequest();
  const command = `sed -i x ${"a ".repeat(7900)}`;
  const shell = { ...JSON.parse(record(1, "assistant", [tool("tool-2", "Bash", { command })])), cwd: "a".repeat(900_000) };
  const session = await upload(author.id, "crafted", payload, [record(0, "assistant", [EDIT]), JSON.stringify(shell)].join("\n"));
  assert.ok(session.sizeBytes < 2000);

  await run(payload);

  const row = await latestRow(payload);
  assert.deepEqual(row.sessionIds, [session.id]);
  const report = await loadReportView(row.id);
  assert.equal(report?.view.sessions.length, 1);
});
