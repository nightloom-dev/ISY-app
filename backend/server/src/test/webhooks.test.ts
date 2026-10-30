import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { analyzePrJob, draftPr, prStateEvent, verifySignature } from "../webhooks.js";

const SECRET = "webhook-secret";
const HEAD_SHA = "a".repeat(40);

function sign(body: Buffer, secret = SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

const CREATED_AT = "2026-08-17T12:00:00Z";

function pullRequest(overrides: Record<string, unknown> = {}): unknown {
  return {
    draft: false,
    created_at: CREATED_AT,
    title: "Add the API",
    head: { sha: HEAD_SHA, ref: "feat/api", repo: { full_name: "acme/api" } },
    user: { login: "dev" },
    ...overrides,
  };
}

function event(overrides: Record<string, unknown> = {}): unknown {
  return {
    action: "opened",
    number: 42,
    pull_request: pullRequest(),
    repository: { full_name: "acme/api" },
    installation: { id: 777 },
    ...overrides,
  };
}

test("verifySignature accepts only the signature GitHub would have sent", () => {
  const body = Buffer.from('{"action":"opened"}');

  assert.equal(verifySignature(SECRET, body, sign(body)), true);
  assert.equal(verifySignature(SECRET, body, sign(body, "other-secret")), false);
  // A tampered body keeps the signature intact but must not verify.
  assert.equal(verifySignature(SECRET, Buffer.concat([body, Buffer.from(" ")]), sign(body)), false);
});

test("verifySignature rejects malformed headers instead of throwing", () => {
  const body = Buffer.from("{}");

  assert.equal(verifySignature(SECRET, body, undefined), false);
  assert.equal(verifySignature(SECRET, body, ""), false);
  assert.equal(verifySignature(SECRET, body, sign(body).slice(0, -2)), false);
  assert.equal(verifySignature(SECRET, body, sign(body).replace("sha256=", "sha512=")), false);
});

test("analyzePrJob keeps the four actions the analysis reacts to", () => {
  for (const action of ["opened", "synchronize", "reopened", "ready_for_review"]) {
    assert.ok(analyzePrJob(event({ action })), `${action} should queue`);
  }
  for (const action of ["closed", "edited", "labeled", "assigned", "converted_to_draft"]) {
    assert.equal(analyzePrJob(event({ action })), undefined, `${action} should be ignored`);
  }
});

test("analyzePrJob stays silent on drafts until they are marked ready", () => {
  const draft = { pull_request: pullRequest({ draft: true }) };

  assert.equal(analyzePrJob(event({ ...draft, action: "opened" })), undefined);
  assert.equal(analyzePrJob(event({ ...draft, action: "synchronize" })), undefined);
  assert.ok(analyzePrJob(event({ ...draft, action: "ready_for_review" })));
});

test("analyzePrJob returns what the worker needs, and nothing when a field is missing", () => {
  assert.deepEqual(analyzePrJob(event()), {
    repoFullName: "acme/api",
    prNumber: 42,
    prHeadSha: HEAD_SHA,
    installationId: 777,
    branch: "feat/api",
    prCreatedAt: CREATED_AT,
    prTitle: "Add the API",
    forkAuthor: null,
  });

  // A title is a label, not a precondition: an event without one still queues.
  assert.equal(
    analyzePrJob(event({ pull_request: pullRequest({ title: undefined }) }))?.prTitle,
    "",
  );

  assert.equal(analyzePrJob(event({ installation: undefined })), undefined);
  assert.equal(analyzePrJob(event({ repository: {} })), undefined);
  assert.equal(analyzePrJob(event({ number: undefined })), undefined);
  assert.equal(analyzePrJob(event({ pull_request: { draft: false } })), undefined);
  // The branch fallback has nothing to work with without these two.
  assert.equal(
    analyzePrJob(event({ pull_request: pullRequest({ created_at: undefined }) })),
    undefined,
  );
  assert.equal(
    analyzePrJob(event({ pull_request: pullRequest({ head: { sha: HEAD_SHA } }) })),
    undefined,
  );
  assert.equal(analyzePrJob({}), undefined);
  assert.equal(analyzePrJob(undefined), undefined);
});

test("analyzePrJob names the author of a pull request from a fork, and only then", () => {
  const head = (repo: unknown) => pullRequest({ head: { sha: HEAD_SHA, ref: "main", repo } });

  // Null, not absent: an absent field is how a payload stored before this one reads.
  assert.equal(analyzePrJob(event())?.forkAuthor, null);
  assert.equal(
    analyzePrJob(event({ pull_request: head({ full_name: "Acme/API" }) }))?.forkAuthor,
    null,
  );
  assert.equal(analyzePrJob(event({ pull_request: head({ full_name: "stranger/api" }) }))?.forkAuthor, "dev");
  // A deleted fork: GitHub sends `head.repo: null`.
  assert.equal(analyzePrJob(event({ pull_request: head(null) }))?.forkAuthor, "dev");
  assert.equal(
    analyzePrJob(event({ pull_request: { ...(head({ full_name: "stranger/api" }) as object), user: undefined } })),
    undefined,
  );
});

test("draftPr names a pull request that is a draft now, whatever the action", () => {
  const draft = pullRequest({ draft: true });
  for (const action of ["converted_to_draft", "synchronize", "opened", "reopened"]) {
    assert.deepEqual(draftPr(event({ action, pull_request: draft })), { repoFullName: "acme/api", prNumber: 42 });
  }
  assert.equal(draftPr(event({ action: "ready_for_review" })), undefined);
  assert.equal(draftPr(event({ pull_request: draft, repository: {} })), undefined);
});

test("a close carries whether it was a merge, and a reopen undoes both", () => {
  const closed = event({ action: "closed", pull_request: pullRequest({ merged: false }) });
  assert.deepEqual(prStateEvent(closed), { repoFullName: "acme/api", prNumber: 42, state: "closed" });

  // GitHub has no "merged" action: the flag on the close is the whole signal.
  const merged = event({ action: "closed", pull_request: pullRequest({ merged: true }) });
  assert.equal(prStateEvent(merged)!.state, "merged");

  assert.equal(prStateEvent(event({ action: "reopened" }))!.state, "open");

  // Actions that say nothing about state, and junk, leave the stored one alone.
  assert.equal(prStateEvent(event({ action: "synchronize" })), undefined);
  assert.equal(prStateEvent(event({ action: "closed", repository: {} })), undefined);
  assert.equal(prStateEvent(undefined), undefined);
});
