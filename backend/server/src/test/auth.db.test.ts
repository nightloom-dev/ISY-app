import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { registerAuthRoutes } from "../routes/auth.js";

const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

const GITHUB_ID = -20;
const LOGIN = "auth-db-test";

let app: FastifyInstance;
let userId: string;
const realFetch = globalThis.fetch;

const cliKeys = () =>
  prisma.apiToken.count({ where: { userId, kind: "cli", revokedAt: null } });

/** One round trip: `/auth/github` issues the state, GitHub brings it back with a code. */
async function signIn(query = "") {
  const start = await app.inject({ method: "GET", url: `/auth/github${query}` });
  const state = new URL(String(start.headers.location)).searchParams.get("state") ?? "";
  // The browser flow's state cookie, sent back the way a browser would.
  const cookie = String(start.headers["set-cookie"] ?? "").split(";")[0];
  return app.inject({
    method: "GET",
    url: `/auth/github/callback?code=test-code&state=${encodeURIComponent(state)}`,
    headers: cookie ? { cookie } : {},
  });
}

before(async () => {
  if (!database) return;
  process.env.GITHUB_OAUTH_CLIENT_ID = "auth-db-test";
  process.env.GITHUB_OAUTH_CLIENT_SECRET = "auth-db-test";
  process.env.PUBLIC_BASE_URL = "https://isy.example";

  // GitHub's two answers, the code exchange and then the profile.
  globalThis.fetch = (async (url: string | URL | Request) =>
    new Response(
      JSON.stringify(
        String(url).includes("/login/oauth/access_token")
          ? { access_token: "auth-db-test" }
          : { id: GITHUB_ID, login: LOGIN },
      ),
    )) as typeof fetch;

  // Solo: the plan sells one key, and that limit is what this file is about.
  const user = await prisma.user.upsert({
    where: { githubId: GITHUB_ID },
    create: { githubId: GITHUB_ID, githubLogin: LOGIN, plan: "solo" },
    update: { plan: "solo", renewsAt: null },
  });
  userId = user.id;
  await prisma.apiToken.deleteMany({ where: { userId } });

  app = Fastify();
  await registerAuthRoutes(app);
  await app.ready();
});

after(async () => {
  if (!database) return;
  globalThis.fetch = realFetch;
  await app.close();
  await prisma.apiToken.deleteMany({ where: { userId } });
});

test("the CLI sign-in mints the plan's one key and then refuses another", { skip: !database }, async () => {
  const first = await signIn();
  assert.equal(first.statusCode, 200);
  assert.match(first.body, /isy init --token isy_/);
  assert.equal(await cliKeys(), 1);

  // Refused the way the keys screen refuses it, with the way on: that screen.
  const second = await signIn();
  assert.equal(second.statusCode, 409);
  assert.match(second.body, /revoke it to issue another/);
  assert.match(second.body, /\/settings\/api_keys/);
  assert.doesNotMatch(second.body, /isy_[A-Za-z0-9_-]{43}/);
  assert.equal(await cliKeys(), 1);

  // The browser's own session is not a machine's key: an account at its limit
  // still signs in to the screen where it makes room.
  const browser = await signIn("?web=1");
  assert.equal(browser.statusCode, 302);
  assert.match(String(browser.headers["set-cookie"]), /isy_token=isy_/);
  assert.equal(await cliKeys(), 1);
});
