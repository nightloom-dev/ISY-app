import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { gzipSync } from "node:zlib";
import type { Octokit } from "@octokit/rest";
import { PLANS } from "../account.js";
import { reposOf } from "../auth.js";
import { prisma } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";
import type { LlmProvider } from "../llm.js";
import { analyzePr } from "../queue.js";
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
const github = {
  paginate: async (method: (params: unknown) => Promise<{ data: unknown }>, params: unknown) =>
    (await method(params)).data,
  rest: {
    pulls: {
      // No commits to match: every session in here joins by its branch.
      listCommits: async () => ({ data: [] }),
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
      headSha: "b".repeat(40),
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
  // A recorded id puts the repository's runs on its author's meter.
  assert.deepEqual(await reposOf([teammate.id]), []);
});

test("a snapshot with nothing in it yet does not read as clean, and the real upload still gets its verdict", { skip: !database }, async () => {
  const payload = pullRequest();
  const session = await upload(author.id, "snapshot", payload, snapshot());

  await run(payload);

  assert.equal(comments.get(payload.prNumber), undefined);
  const first = await latestRow(payload);
  assert.equal(first.outcome, "silent");
  assert.deepEqual(first.sessionIds, []);

  await upload(author.id, "snapshot", payload, edited());
  await run(payload);

  assert.deepEqual((await latestRow(payload)).sessionIds, [session.id]);
  assert.match(comments.get(payload.prNumber) ?? "", /nothing to note[^]*1 session analysed/);
});

test("a session that edited nothing does not disturb a verdict that stands", { skip: !database }, async () => {
  const payload = pullRequest();
  const editor = await upload(author.id, "reused-editor", payload, risky());
  await run(payload, declining);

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
});
