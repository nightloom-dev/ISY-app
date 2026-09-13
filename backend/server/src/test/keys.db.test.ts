import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { cleanKeyName, registerKeyRoutes, serializeKey } from "../routes/keys.js";
import { hashToken, tokenPreview } from "../tokens.js";

const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

const TOKEN = "keys-db-test-token";

let app: FastifyInstance;
let userId: string;
let otherUserId: string;
/** The row the cookie/bearer carries: the one row the list has to mark. */
let sessionTokenId: string;

function request(method: string, url: string, payload?: Record<string, unknown>) {
  return app.inject({
    method: method as "GET",
    url,
    headers: { authorization: `Bearer ${TOKEN}` },
    ...(payload ? { payload } : {}),
  });
}

before(async () => {
  if (!database) return;

  // Admitted on both halves, so nothing below is measuring the waitlist — the
  // route lets a waiting account through (`routes/keys.ts`), and the last test
  // here is the one that says so. On a plan that allows more than one key:
  // every test but the last two is about what the route does, not about what a
  // plan permits.
  const user = await prisma.user.upsert({
    where: { githubId: -4 },
    create: { githubId: -4, githubLogin: "keys-db-test", admittedAt: new Date(), plan: "team" },
    update: { admittedAt: new Date(), plan: "team" },
  });
  userId = user.id;

  const other = await prisma.user.upsert({
    where: { githubId: -5 },
    create: { githubId: -5, githubLogin: "keys-db-test-other", admittedAt: new Date() },
    update: { admittedAt: new Date() },
  });
  otherUserId = other.id;

  // Left over from an interrupted run: the counts below are absolute.
  await prisma.apiToken.deleteMany({ where: { userId: { in: [userId, otherUserId] } } });

  const session = await prisma.apiToken.create({
    data: { userId, kind: "web", preview: tokenPreview(TOKEN), tokenHash: hashToken(TOKEN) },
  });
  sessionTokenId = session.id;

  app = Fastify();
  await registerKeyRoutes(app);
  await app.ready();
});

after(async () => {
  if (!database) return;
  await app.close();
  await prisma.apiToken.deleteMany({ where: { userId: { in: [userId, otherUserId] } } });
});

test("a created key comes back once as a token and after that as a preview", { skip: !database }, async () => {
  const created = await request("POST", "/api/v1/keys", { name: "  work   laptop " });
  assert.equal(created.statusCode, 201);

  const body = created.json() as { token: string; key: { id: string; name: string; preview: string } };
  assert.match(body.token, /^isy_[A-Za-z0-9_-]{43}$/);
  // Whitespace folded, not stored as typed.
  assert.equal(body.key.name, "work laptop");
  assert.equal(body.key.preview, tokenPreview(body.token));

  // The token is not stored, so the preview is all a later read can show.
  const stored = await prisma.apiToken.findUniqueOrThrow({ where: { id: body.key.id } });
  assert.equal(stored.tokenHash, hashToken(body.token));
  assert.equal(stored.kind, "cli");

  const listed = await request("GET", "/api/v1/keys");
  assert.equal(listed.statusCode, 200);
  const keys = (listed.json() as { keys: { id: string; current: boolean }[] }).keys;
  assert.deepEqual(
    keys.map((key) => key.id).sort(),
    [body.key.id, sessionTokenId].sort(),
  );
  // Only the token the request arrived with, or the screen would warn twice.
  assert.deepEqual(
    keys.filter((key) => key.current).map((key) => key.id),
    [sessionTokenId],
  );
});

test("a revoked key leaves the list and stops authenticating", { skip: !database }, async () => {
  const created = await request("POST", "/api/v1/keys", { name: "to be revoked" });
  const { token, key } = created.json() as { token: string; key: { id: string } };

  const signIn = (): Promise<{ statusCode: number }> =>
    app.inject({
      method: "GET",
      url: "/api/v1/keys",
      headers: { authorization: `Bearer ${token}` },
    });

  // A key is usable the moment it is handed over — that is what `isy init` does.
  assert.equal((await signIn()).statusCode, 200);

  const revoked = await request("DELETE", `/api/v1/keys/${key.id}`);
  assert.equal(revoked.statusCode, 204);
  assert.equal((await signIn()).statusCode, 401);

  const row = await prisma.apiToken.findUniqueOrThrow({ where: { id: key.id } });
  assert.notEqual(row.revokedAt, null);

  const listed = await request("GET", "/api/v1/keys");
  const ids = (listed.json() as { keys: { id: string }[] }).keys.map((one) => one.id);
  assert.equal(ids.includes(key.id), false);

  // Twice is not an error the screen can act on: the row is already gone.
  const again = await request("DELETE", `/api/v1/keys/${key.id}`);
  assert.equal(again.statusCode, 404);
});

test("another account's key is not revocable and reads as missing", { skip: !database }, async () => {
  const theirs = await prisma.apiToken.create({
    data: { userId: otherUserId, kind: "cli", tokenHash: hashToken("keys-db-test-theirs") },
  });

  const answer = await request("DELETE", `/api/v1/keys/${theirs.id}`);
  assert.equal(answer.statusCode, 404);

  const row = await prisma.apiToken.findUniqueOrThrow({ where: { id: theirs.id } });
  assert.equal(row.revokedAt, null);
});

test("revoking the key the browser is signed in with clears the cookie", { skip: !database }, async () => {
  const mine = await prisma.apiToken.create({
    data: { userId, kind: "web", tokenHash: hashToken("keys-db-test-session-2") },
  });

  // A key that is not the caller's own token leaves the cookie alone.
  const other = await request("DELETE", `/api/v1/keys/${mine.id}`);
  assert.equal(other.statusCode, 204);
  assert.equal(other.headers["set-cookie"], undefined);

  const self = await request("DELETE", `/api/v1/keys/${sessionTokenId}`);
  assert.equal(self.statusCode, 204);
  assert.match(String(self.headers["set-cookie"]), /isy_token=; .*Max-Age=0/);

  // Put it back: the remaining tests still sign in with it.
  await prisma.apiToken.update({ where: { id: sessionTokenId }, data: { revokedAt: null } });
});

test("cleanKeyName keeps a name only when one was typed", () => {
  assert.equal(cleanKeyName("  laptop  "), "laptop");
  assert.equal(cleanKeyName("two   spaces"), "two spaces");
  assert.equal(cleanKeyName("   "), null);
  assert.equal(cleanKeyName(""), null);
  assert.equal(cleanKeyName(undefined), null);
  assert.equal(cleanKeyName(42), null);
  assert.equal(cleanKeyName("x".repeat(200))?.length, 64);
});

test("serializeKey narrows a kind the screen would not know how to label", () => {
  const row = {
    id: "k1",
    name: null,
    kind: "something-else",
    preview: null,
    createdAt: new Date("2026-09-01T10:00:00Z"),
    lastUsedAt: null,
  };

  assert.equal(serializeKey(row, "k9").kind, "cli");
  assert.equal(serializeKey(row, "k9").current, false);
  assert.equal(serializeKey(row, "k1").current, true);
  assert.equal(serializeKey({ ...row, kind: "web" }, "k9").kind, "web");
  assert.equal(serializeKey(row, "k9").createdAt, "2026-09-01T10:00:00.000Z");
});

test("a one-key plan issues one key and then says so", { skip: !database }, async () => {
  await prisma.user.update({ where: { id: userId }, data: { plan: "solo" } });
  try {
    const listed = await request("GET", "/api/v1/keys");
    assert.equal((listed.json() as { max: number }).max, 1);

    // The browser's own session is in that list and must not count against the
    // one key the plan is selling.
    await prisma.apiToken.deleteMany({ where: { userId, kind: "cli" } });
    const first = await request("POST", "/api/v1/keys");
    assert.equal(first.statusCode, 201);

    const second = await request("POST", "/api/v1/keys");
    assert.equal(second.statusCode, 409);
    assert.match((second.json() as { error: string }).error, /revoke it to issue another/);

    // Replaceable, not collectable: revoking the one key frees the slot.
    const { key } = first.json() as { key: { id: string } };
    assert.equal((await request("DELETE", `/api/v1/keys/${key.id}`)).statusCode, 204);
    assert.equal((await request("POST", "/api/v1/keys")).statusCode, 201);
  } finally {
    await prisma.user.update({ where: { id: userId }, data: { plan: "team" } });
  }
});

test("an account still on the waitlist keeps its keys", { skip: !database }, async () => {
  const waiting = await prisma.user.upsert({
    where: { githubId: -6 },
    create: { githubId: -6, githubLogin: "keys-db-test-waiting", plan: "team" },
    update: { admittedAt: null, plan: "team" },
  });
  const token = "keys-db-test-waiting-token";
  await prisma.apiToken.deleteMany({ where: { userId: waiting.id } });
  await prisma.apiToken.create({
    data: {
      userId: waiting.id,
      kind: "web",
      preview: tokenPreview(token),
      tokenHash: hashToken(token),
    },
  });

  try {
    // Signed in, not let in. It can already hold a key — the CLI flow of
    // `/auth/github` issues one — so the screen that lists and replaces keys is
    // the same grant by another door, and `isy init` needs it to finish.
    const listed = await app.inject({
      method: "GET",
      url: "/api/v1/keys",
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(listed.statusCode, 200);
    assert.equal((listed.json() as { waitlisted: boolean }).waitlisted, true);

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/keys",
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(created.statusCode, 201);
  } finally {
    await prisma.apiToken.deleteMany({ where: { userId: waiting.id } });
  }
});
