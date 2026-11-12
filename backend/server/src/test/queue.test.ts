import assert from "node:assert/strict";
import { test } from "node:test";
import { CascadeError } from "../cascade.js";
import { MalformedAnswer } from "../llm.js";
import { isConnectionLoss, isFinalAttempt, payloadsFromPulls, retryDelayMs, withConnectionRetry } from "../queue.js";

test("retryDelayMs walks the 1/5/25 minute backoff, then gives up", () => {
  assert.equal(retryDelayMs(1), 60_000);
  assert.equal(retryDelayMs(2), 5 * 60_000);
  assert.equal(retryDelayMs(3), 25 * 60_000);
  assert.equal(retryDelayMs(4), undefined);
});

test("a gateway refusing the account ends the job on the first attempt", () => {
  const refused = Object.assign(new Error("llm request failed: 402 out of credits"), {
    status: 402,
  });
  assert.equal(isFinalAttempt(refused, 1), true);

  // Malformed twice in a row: the cascade already spent the one repeat worth making.
  const garbled = new CascadeError("pro", new MalformedAnswer("deep response does not match the schema"));
  assert.equal(isFinalAttempt(garbled, 1), true);

  // Everything else still walks the backoff to the end — a GitHub 403 included,
  // which is how GitHub answers a secondary rate limit.
  const limited = Object.assign(new Error("You have exceeded a secondary rate limit"), {
    name: "HttpError",
    status: 403,
  });
  assert.equal(isFinalAttempt(limited, 1), false);
  // The same 403 on the diff the deep stage fetches reaches the queue wrapped.
  assert.equal(isFinalAttempt(new CascadeError("pro", limited), 1), false);
  assert.equal(isFinalAttempt(new Error("socket hang up"), 1), false);
  assert.equal(isFinalAttempt(new Error("socket hang up"), 4), true);
});

test("a job that finishes during a database blip records its outcome anyway", async () => {
  let calls = 0;
  const refused = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });

  const result = await withConnectionRetry(async () => {
    calls += 1;
    if (calls < 3) throw refused;
    return "done";
  }, 0);

  assert.equal(result, "done");
  assert.equal(calls, 3);
});

test("a lost connection is repeated, a rejected query is not", async () => {
  const refused = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
  const rejected = Object.assign(new Error("record not found"), { code: "P2025" });

  assert.equal(isConnectionLoss(refused), true);
  assert.equal(isConnectionLoss(rejected), false);
  assert.equal(isConnectionLoss(new Error("socket hang up")), false);

  // The shapes a real Postgres restart actually produces, taken off the wire.
  // Neither carries the driver's code where an error normally keeps it, which
  // is how the first version of this passed its tests and retried nothing.
  const restarted = Object.assign(new Error(""), {
    code: "P2039",
    meta: {
      modelName: "Job",
      driverAdapterError: {
        name: "DriverAdapterError",
        cause: { code: "57P01", message: "terminating connection due to administrator command" },
      },
    },
  });
  assert.equal(isConnectionLoss(restarted), true);
  assert.equal(isConnectionLoss(new Error("Connection terminated unexpectedly")), true);

  // Still only connection loss: a query the adapter rejects wears P2039 too.
  const badQuery = Object.assign(new Error("relation does not exist"), {
    code: "P2039",
    meta: { driverAdapterError: { cause: { code: "42P01" } } },
  });
  assert.equal(isConnectionLoss(badQuery), false);

  // A query the database refuses on its merits throws on the first try: the
  // repeat only exists for the failure that fixes itself.
  let attempts = 0;
  await assert.rejects(
    withConnectionRetry(async () => {
      attempts += 1;
      throw rejected;
    }, 0),
    { message: "record not found" },
  );
  assert.equal(attempts, 1);

  // A blip that outlasts the tries gives up and lets the stale reclaim have it.
  attempts = 0;
  await assert.rejects(
    withConnectionRetry(async () => {
      attempts += 1;
      throw refused;
    }, 0),
    { message: "connect ECONNREFUSED" },
  );
  assert.equal(attempts, 3);
});

test("an open pull request found by branch queues what its webhook would have, and a draft queues nothing", () => {
  // The fields GET /pulls returns that the payload is made of.
  const pull = (number: number, draft: boolean) => ({
    number,
    draft,
    title: `pr ${number}`,
    created_at: "2026-11-01T10:00:00Z",
    user: { login: "alice" },
    head: { sha: `sha${number}`, ref: "feat", repo: { full_name: "acme/app" } },
  });

  const payloads = payloadsFromPulls([pull(7, false), pull(8, true)], "acme/app", 42);

  assert.equal(payloads.length, 1);
  assert.equal(payloads[0]!.prNumber, 7);
  assert.equal(payloads[0]!.prHeadSha, "sha7");
  assert.equal(payloads[0]!.branch, "feat");
  assert.equal(payloads[0]!.installationId, 42);
  assert.equal(payloads[0]!.prTitle, "pr 7");
  assert.equal(payloads[0]!.forkAuthor, null);
});
