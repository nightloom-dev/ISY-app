import assert from "node:assert/strict";
import { test } from "node:test";
import type { Octokit } from "@octokit/rest";
import { prisma } from "../db.js";
import { clearSticky, findSticky, upsertSticky } from "../publish.js";
import { MARKER } from "../report.js";

// The sticky logic is mostly a `PrComment` upsert, so this one hits a real
// database and skips when there is none. GitHub is the part that is faked.
const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

const REPO = "acme/publish-db-test";
const BODY = `### 🔍 ISY\n\n${MARKER}`;
const EMPTY = `### 🔍 ISY\n\nNo signals in the latest revision.\n\n${MARKER}`;
const APP_ID = "424242";
process.env.GITHUB_APP_ID = APP_ID;

/** Only the App's own comment is ISY's to edit, whoever else carries the marker. */
const own = (id: number, body: string) => ({
  id,
  body,
  performed_via_github_app: { id: Number(APP_ID) },
});

/** The same comment as GitHub returns it when it omits the App field. */
const ownWithoutApp = (id: number, body: string) => ({ id, body, user: { type: "Bot" } });

interface Recorded {
  listed: number;
  created: number;
  updated: Array<{ id: number; body: string }>;
}

/** Minimal stand-in for the endpoints the sticky comment uses, plus a call log to assert on. */
function fakeOctokit(
  comments: Array<{
    id: number;
    body: string;
    user?: { type: string };
    performed_via_github_app?: { id: number };
  }>,
  options: { updateStatus?: number } = {},
): { octokit: Octokit; calls: Recorded } {
  const calls: Recorded = { listed: 0, created: 0, updated: [] };
  let nextId = 5000;

  const octokit = {
    paginate: async () => {
      calls.listed += 1;
      return comments;
    },
    rest: {
      issues: {
        listComments: () => undefined,
        createComment: async ({ body }: { body: string }) => {
          calls.created += 1;
          const id = (nextId += 1);
          comments.push(own(id, body));
          return { data: { id } };
        },
        updateComment: async ({ comment_id, body }: { comment_id: number; body: string }) => {
          if (options.updateStatus !== undefined) {
            throw Object.assign(new Error("gone"), { status: options.updateStatus });
          }
          calls.updated.push({ id: comment_id, body });
          return { data: { id: comment_id } };
        },
      },
    },
  };

  return { octokit: octokit as unknown as Octokit, calls };
}

function commentIdOf(prNumber: number): Promise<bigint | undefined> {
  return prisma.prComment
    .findUnique({ where: { repoFullName_prNumber: { repoFullName: REPO, prNumber } } })
    .then((row) => row?.commentId);
}

test("sticky comment", { skip: database ? false : "no DATABASE_URL" }, async (t) => {
  // One pull request number per case: the cases share a table, not a state.
  const seed = (prNumber: number, commentId: number) =>
    prisma.prComment.create({ data: { repoFullName: REPO, prNumber, commentId } });

  t.after(() => prisma.prComment.deleteMany({ where: { repoFullName: REPO } }));
  await prisma.prComment.deleteMany({ where: { repoFullName: REPO } });

  await t.test("the first run creates the comment and remembers it", async () => {
    const { octokit, calls } = fakeOctokit([]);

    assert.equal(await findSticky(octokit, REPO, 1), undefined);
    const id = await upsertSticky(octokit, REPO, 1, undefined, BODY);

    assert.equal(calls.created, 1);
    assert.equal(calls.updated.length, 0);
    assert.equal(await findSticky(octokit, REPO, 1), id);
    assert.equal(Number(await commentIdOf(1)), id);
  });

  await t.test("a later run edits that comment without listing the pull request", async () => {
    await seed(2, 901);
    const { octokit, calls } = fakeOctokit([own(901, BODY)]);

    const existing = await findSticky(octokit, REPO, 2);
    const id = await upsertSticky(octokit, REPO, 2, existing, "updated");

    assert.equal(id, 901);
    assert.equal(calls.listed, 0, "the remembered id makes the scan unnecessary");
    assert.equal(calls.created, 0);
    assert.deepEqual(calls.updated, [{ id: 901, body: "updated" }]);
  });

  await t.test("a lost row is recovered from the marker, not duplicated", async () => {
    const { octokit, calls } = fakeOctokit([
      { id: 500, body: "unrelated review comment" },
      // A human quote-reply carries the marker but not the App authorship.
      { id: 700, body: `> quoting the notes\n${MARKER}` },
      own(901, BODY),
    ]);

    const existing = await findSticky(octokit, REPO, 3);
    const id = await upsertSticky(octokit, REPO, 3, existing, "recovered");

    assert.equal(id, 901);
    assert.equal(calls.listed, 1);
    assert.equal(calls.created, 0, "the existing comment is edited, not duplicated");
    assert.deepEqual(calls.updated, [{ id: 901, body: "recovered" }]);
    // The scan repopulates the row, so the next run skips the listing again.
    assert.equal(Number(await commentIdOf(3)), 901);
  });

  await t.test("a comment deleted by hand is recreated instead of failing the job", async () => {
    await seed(4, 901);
    const { octokit, calls } = fakeOctokit([], { updateStatus: 404 });

    const id = await upsertSticky(octokit, REPO, 4, 901, BODY);

    assert.equal(calls.created, 1);
    assert.notEqual(id, 901);
    assert.equal(Number(await commentIdOf(4)), id);
  });

  await t.test("an error that is not a missing comment stays an error", async () => {
    await seed(5, 901);
    const { octokit } = fakeOctokit([], { updateStatus: 500 });

    await assert.rejects(() => upsertSticky(octokit, REPO, 5, 901, BODY), /gone/);
  });

  await t.test("a comment with nothing left to say is emptied, never recreated", async () => {
    await seed(6, 901);
    const { octokit, calls } = fakeOctokit([own(901, BODY)]);

    assert.equal(await clearSticky(octokit, REPO, 6, 901, EMPTY), 901);
    assert.deepEqual(calls.updated, [{ id: 901, body: EMPTY }]);

    // Every later push settles the same way: the comment already says it, so a
    // byte-identical edit is a write spent on nothing.
    const again = fakeOctokit([own(901, EMPTY)]);
    assert.equal(await clearSticky(again.octokit, REPO, 6, 901, EMPTY), 901);
    assert.deepEqual(again.calls.updated, []);

    // Deleted by hand: the empty text is not worth posting again, and the row
    // that pointed at the comment goes with it.
    await seed(8, 901);
    const gone = fakeOctokit([], { updateStatus: 404 });
    assert.equal(await clearSticky(gone.octokit, REPO, 8, 901, EMPTY), undefined);
    assert.equal(gone.calls.created, 0);
    assert.equal(await commentIdOf(8), undefined);
  });

  await t.test("a run-summary comment is created already empty of findings", async () => {
    const { octokit, calls } = fakeOctokit([]);

    const id = await upsertSticky(octokit, REPO, 10, undefined, EMPTY, true);
    assert.equal(calls.created, 1);

    // Marked emptied on creation, so the silent run after it rewrites nothing.
    const again = fakeOctokit([own(id, EMPTY)]);
    assert.equal(await clearSticky(again.octokit, REPO, 10, id, EMPTY), id);
    assert.deepEqual(again.calls.updated, []);
  });

  await t.test("a human quoting the report is never mistaken for ours", async () => {
    const { octokit } = fakeOctokit([{ id: 700, body: `> quoted\n${MARKER}` }]);

    assert.equal(await findSticky(octokit, REPO, 7), undefined);
  });

  await t.test("a marked comment with no App field is recognised by its bot author", async () => {
    const { octokit } = fakeOctokit([
      { id: 700, body: `> quoted\n${MARKER}` },
      ownWithoutApp(902, BODY),
    ]);

    assert.equal(await findSticky(octokit, REPO, 9), 902);
  });
});
