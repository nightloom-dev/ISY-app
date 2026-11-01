import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import Fastify from "fastify";
import { parseJsonBody } from "../body.js";

const MB = 1024 * 1024;
const sha = "a".repeat(40);

/** The two limits there are: an upload's, and what every other route is given or below. */
function server() {
  const app = Fastify();
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, parseJsonBody);
  const answer = async (request: { body: unknown; rawBody?: Buffer }) => ({
    sent: request.rawBody?.length,
    read: request.body === undefined ? undefined : typeof request.body,
  });
  app.post("/upload", { bodyLimit: 50 * MB }, answer);
  app.post("/webhook", { bodyLimit: MB }, answer);
  return app;
}

function post(app: ReturnType<typeof server>, url: string, body: Buffer | string, gzip = true) {
  return app.inject({
    method: "POST",
    url,
    headers: { "content-type": "application/json", ...(gzip ? { "content-encoding": "gzip" } : {}) },
    payload: gzip ? gzipSync(body) : body,
  });
}

test("an upload is read at the schema's limits, whatever its transcript weighs", async () => {
  const app = server();
  const body = JSON.stringify({
    sessionId: "s".repeat(128),
    contentHash: `sha256:${"a".repeat(64)}`,
    startedAt: "2026-10-30T10:00:00.000Z",
    endedAt: "2026-10-30T11:00:00.000Z",
    git: { remote: "acme/app", branch: "b".repeat(255), headSha: sha, recentShas: Array(100).fill(sha) },
    transcript: randomBytes(3 * MB).toString("base64"),
    commits: Array.from({ length: 100 }, (_, records) => ({ sha, records })),
  });
  assert.ok(body.length > 4 * MB);

  const answer = await post(app, "/upload", body);
  assert.equal(answer.statusCode, 200, answer.body);
  assert.equal(answer.json().read, "object");
});

test("a body that is more than one long string and small fields is refused before it is parsed", async () => {
  const app = server();
  const long = "a".repeat(16_400);
  const forms: Record<string, string> = {
    // About 26 B of heap a byte: 79 MB of it overruns a default heap.
    arrays: `{"x":[${Array(200_000).fill("[[[[[[[[]]]]]]]]").join(",")}]}`,
    objects: `{"x":[${Array(1_100_000).fill("{}").join(",")}]}`,
    numbers: `{"x":[${Array(1_100_000).fill(1).join(",")}]}`,
    // Each key is hashed by its length alone, so each is compared with all the ones before it.
    keys: `{${Array.from({ length: 200 }, (_, i) => `"${long}${i}":0`).join(",")}}`,
    strings: JSON.stringify({ transcript: "a".repeat(3 * MB), other: "b".repeat(3 * MB) }),
  };

  const parse = JSON.parse;
  let parsed = 0;
  JSON.parse = (...args: Parameters<typeof parse>) => {
    parsed += 1;
    return parse(...args);
  };
  try {
    for (const [name, body] of Object.entries(forms)) {
      for (const gzip of [true, false]) {
        const answer = await post(app, "/upload", body, gzip);
        assert.equal(answer.statusCode, 413, `${name}, gzip ${gzip}`);
      }
    }
    assert.equal(parsed, 0);
  } finally {
    JSON.parse = parse;
  }
});

test("a route with a small limit reads every shape it lets in", async () => {
  const app = server();
  const dense = `[${Array(699_049).fill("[]").join(",")}]`;
  assert.ok(dense.length <= 2 * MB && dense.length > 2 * MB - 8);

  const inflated = await post(app, "/webhook", dense);
  assert.equal(inflated.statusCode, 200, inflated.body);
  assert.equal(inflated.json().read, "object");

  // What a webhook is, and what its signature has to cover: the bytes as sent.
  const plain = JSON.stringify({ action: "opened", pull_request: { title: "a, b: [c] {d}".repeat(5000) } });
  const answer = await post(app, "/webhook", plain, false);
  assert.equal(answer.statusCode, 200, answer.body);
  assert.deepEqual(answer.json(), { sent: plain.length, read: "object" });
});

test("a body that cannot be read says why", async () => {
  const app = server();
  assert.equal((await post(app, "/webhook", "x".repeat(2 * MB + 1))).statusCode, 413);
  assert.equal((await post(app, "/webhook", "not gzip", false)).statusCode, 400);
  assert.equal((await post(app, "/webhook", "not json")).statusCode, 400);

  const notGzip = await app.inject({
    method: "POST",
    url: "/webhook",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    payload: "not gzip",
  });
  assert.equal(notGzip.statusCode, 400);
  assert.match(notGzip.json().message, /gzip/);

  const empty = await post(app, "/webhook", "", false);
  assert.equal(empty.statusCode, 200, empty.body);
  assert.equal(empty.json().read, undefined);
});
