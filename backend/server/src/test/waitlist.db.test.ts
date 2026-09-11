import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { registerSessionRoutes } from "../routes/sessions.js";
import { hashToken } from "../tokens.js";
import { admitUsers, revokeUsers, waitingUsers } from "../waitlist.js";

const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

// Negative ids: the dev database is shared with real work.
const TEST_USERS = { githubId: { in: [-31, -32, -33, -34] } };
const IN_TOKEN = "waitlist-db-test-in";
const OUT_TOKEN = "waitlist-db-test-out";
const OUT_LOGIN = "waitlist-db-test-32";
const savedWaitlist = process.env.ISY_WAITLIST;

let app: FastifyInstance;
let outId: string;

async function seed(
  githubId: number,
  token: string,
  admittedAt: Date | null,
  createdAt = new Date(),
): Promise<string> {
  const user = await prisma.user.upsert({
    where: { githubId },
    create: { githubId, githubLogin: `waitlist-db-test${githubId}`, admittedAt, createdAt },
    update: { admittedAt, createdAt },
  });
  await prisma.apiToken.upsert({
    where: { tokenHash: hashToken(token) },
    create: { tokenHash: hashToken(token), userId: user.id },
    update: { userId: user.id, revokedAt: null },
  });
  return user.id;
}

const get = (url: string, token: string) =>
  app.inject({ url, headers: { authorization: `Bearer ${token}` } });

before(async () => {
  if (!database) return;
  delete process.env.ISY_WAITLIST;
  await seed(-31, IN_TOKEN, new Date());
  outId = await seed(-32, OUT_TOKEN, null);

  app = Fastify();
  await registerSessionRoutes(app);
  await app.ready();
});

after(async () => {
  if (!database) return;
  await app.close();
  const users = await prisma.user.findMany({ where: TEST_USERS, select: { id: true } });
  await prisma.apiToken.deleteMany({ where: { userId: { in: users.map((user) => user.id) } } });
  await prisma.user.deleteMany({ where: TEST_USERS });
  if (savedWaitlist === undefined) delete process.env.ISY_WAITLIST;
  else process.env.ISY_WAITLIST = savedWaitlist;
});

test("an account on the waitlist is told so, and only /me lets it through", {
  skip: !database,
}, async () => {
  const blocked = await get("/api/v1/settings", OUT_TOKEN);
  assert.equal(blocked.statusCode, 403);
  assert.deepEqual(blocked.json(), { error: "waitlisted" });
  assert.equal((await get("/api/v1/me", OUT_TOKEN)).json().waitlisted, true);

  assert.equal((await get("/api/v1/settings", IN_TOKEN)).statusCode, 200);
  assert.equal((await get("/api/v1/me", IN_TOKEN)).json().waitlisted, false);
});

test("ISY_WAITLIST=off lets everyone through", { skip: !database }, async () => {
  process.env.ISY_WAITLIST = "off";
  try {
    assert.equal((await get("/api/v1/settings", OUT_TOKEN)).statusCode, 200);
    assert.equal((await get("/api/v1/me", OUT_TOKEN)).json().waitlisted, false);
  } finally {
    delete process.env.ISY_WAITLIST;
  }
});

test("--next lets in whoever waited longest", { skip: !database }, async () => {
  // Older than any real account, so these two head the queue.
  const oldest = await seed(-33, "waitlist-db-test-oldest", null, new Date("2000-01-01T00:00:00Z"));
  const second = await seed(-34, "waitlist-db-test-second", null, new Date("2000-01-02T00:00:00Z"));

  assert.deepEqual((await waitingUsers({ next: 2 })).map((user) => user.id), [oldest, second]);
  assert.equal(await admitUsers([oldest]), 1);
  assert.equal(await admitUsers([oldest]), 0);
  assert.deepEqual((await waitingUsers({ next: 1 })).map((user) => user.id), [second]);
});

test("admit and revoke take effect on the very next request, same token", {
  skip: !database,
}, async () => {
  assert.equal(await admitUsers([outId]), 1);
  assert.equal((await get("/api/v1/settings", OUT_TOKEN)).statusCode, 200);

  assert.equal(await revokeUsers([OUT_LOGIN]), 1);
  assert.equal(await revokeUsers([OUT_LOGIN]), 0);
  assert.equal((await get("/api/v1/settings", OUT_TOKEN)).statusCode, 403);
});
