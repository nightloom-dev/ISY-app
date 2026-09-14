import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { registerPairingRoutes } from "../routes/pairing.js";
import { hashToken, tokenPreview } from "../tokens.js";

const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

const TOKEN = "pairing-db-test-token";

let app: FastifyInstance;
let userId: string;
const savedWebUrl = process.env.PUBLIC_WEB_URL;

interface Opened {
  deviceCode: string;
  userCode: string;
  connectUrl: string;
}

function open() {
  return app.inject({ method: "POST", url: "/api/v1/cli/pairings" });
}

function poll(deviceCode: string) {
  return app.inject({ method: "GET", url: `/api/v1/cli/pairings/${deviceCode}` });
}

function claim(userCode: string) {
  return app.inject({
    method: "POST",
    url: `/api/v1/cli/pairings/${userCode}/key`,
    headers: { authorization: `Bearer ${TOKEN}` },
    payload: { name: "paired laptop" },
  });
}

const cliKeys = (owner: string) =>
  prisma.apiToken.count({ where: { userId: owner, kind: "cli", revokedAt: null } });

before(async () => {
  if (!database) return;
  // The route builds the URL the browser is sent to; without an address there
  // is no page to open and it answers 503 instead.
  process.env.PUBLIC_WEB_URL = "https://isy.example";

  // `team`, so the plan's key limit is not what any of this measures.
  const user = await prisma.user.upsert({
    where: { githubId: -8 },
    create: { githubId: -8, githubLogin: "pairing-db-test", plan: "team" },
    update: { plan: "team" },
  });
  userId = user.id;

  await prisma.apiToken.deleteMany({ where: { userId } });
  await prisma.apiToken.create({
    data: { userId, kind: "web", preview: tokenPreview(TOKEN), tokenHash: hashToken(TOKEN) },
  });

  app = Fastify();
  await registerPairingRoutes(app);
  await app.ready();
});

after(async () => {
  if (!database) return;
  await app.close();
  await prisma.apiToken.deleteMany({ where: { userId } });
  if (savedWebUrl === undefined) delete process.env.PUBLIC_WEB_URL;
  else process.env.PUBLIC_WEB_URL = savedWebUrl;
});

test("a key made in the browser reaches the terminal that is waiting", { skip: !database }, async () => {
  const opened = await open();
  assert.equal(opened.statusCode, 201);
  const pairing = opened.json() as Opened;
  assert.match(pairing.userCode, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(
    pairing.connectUrl,
    `https://isy.example/settings/api_keys?connect=${encodeURIComponent(pairing.userCode)}`,
  );
  // The half the browser sees is not the half that collects the token.
  assert.notEqual(pairing.deviceCode, pairing.userCode);

  // Asked twice on purpose: a pending pairing is not consumed by being read.
  assert.deepEqual((await poll(pairing.deviceCode)).json(), { status: "pending" });
  assert.deepEqual((await poll(pairing.deviceCode)).json(), { status: "pending" });

  const claimed = await claim(pairing.userCode);
  assert.equal(claimed.statusCode, 201);
  const handed = claimed.json() as { token: string; delivered: boolean; key: { name: string } };
  assert.equal(handed.delivered, true);
  assert.equal(handed.key.name, "paired laptop");

  // The same string, and a real key: this is what the CLI stores and signs with.
  const ready = await poll(pairing.deviceCode);
  assert.equal(ready.statusCode, 200);
  assert.deepEqual(ready.json(), {
    status: "ready",
    token: handed.token,
    githubLogin: "pairing-db-test",
  });
  const stored = await prisma.apiToken.findUniqueOrThrow({
    where: { tokenHash: hashToken(handed.token) },
  });
  assert.equal(stored.userId, userId);
  assert.equal(stored.kind, "cli");

  // Handed over once. The second ask is a second machine.
  assert.equal((await poll(pairing.deviceCode)).statusCode, 404);
});

test("a code nobody is waiting on costs no key", { skip: !database }, async () => {
  const before = await cliKeys(userId);

  // Expired, never issued, and not even code-shaped: all of them are refused
  // before anything is minted, because a key spent on nobody is the one key a
  // personal plan has.
  assert.equal((await claim("ZZZZ-ZZZZ")).statusCode, 404);
  assert.equal((await claim("not-a-code")).statusCode, 404);

  const pairing = (await open()).json() as Opened;
  assert.equal((await claim(pairing.userCode)).statusCode, 201);
  // Claimed already: the terminal stopped asking the moment it got the first.
  assert.equal((await claim(pairing.userCode)).statusCode, 404);

  assert.equal(await cliKeys(userId), before + 1);
});

test("no dashboard address means no page to open", { skip: !database }, async () => {
  delete process.env.PUBLIC_WEB_URL;
  const saved = process.env.PUBLIC_BASE_URL;
  delete process.env.PUBLIC_BASE_URL;
  try {
    // The CLI reads this as "this server cannot pair" and falls back to the
    // sign-in page that prints a token.
    assert.equal((await open()).statusCode, 503);
  } finally {
    process.env.PUBLIC_WEB_URL = "https://isy.example";
    if (saved !== undefined) process.env.PUBLIC_BASE_URL = saved;
  }
});
