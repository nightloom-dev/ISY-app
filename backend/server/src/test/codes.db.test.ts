import assert from "node:assert/strict";
import { test } from "node:test";
import { issueCode, redeemCode } from "../codes.js";
import { prisma } from "../db.js";

// What redeeming does is a few reads and an insert, and their order is the
// rule, so this hits a real database and skips when there is none (same shape
// as `billing.db.test.ts`).
const database = await prisma.$queryRaw`select 1`.then(
  () => true,
  () => false,
);

const DAY_MS = 24 * 60 * 60 * 1000;

/** A fresh account: back on free, with nothing minted or redeemed by an earlier run. */
async function account(githubId: number, login: string): Promise<string> {
  const user = await prisma.user.upsert({
    where: { githubId },
    create: { githubId, githubLogin: login },
    update: { plan: "free", renewsAt: null },
  });
  await prisma.promoCode.deleteMany({ where: { createdById: user.id } });
  await prisma.redemption.deleteMany({ where: { userId: user.id } });
  await prisma.creditEntry.deleteMany({ where: { userId: user.id } });
  return user.id;
}

test("a plan code that would cut a running plan short is kept for later, not spent", {
  skip: !database,
}, async (t) => {
  const now = new Date();
  const issuer = await account(-102, "codes-db-test-issuer");
  const holder = await account(-103, "codes-db-test-holder");
  t.after(() => prisma.user.deleteMany({ where: { id: { in: [issuer, holder] } } }));

  const { code } = await issueCode(issuer, { grant: "plan", plan: "pro", days: 14 }, now);
  const yearEnd = new Date(now.getTime() + 300 * DAY_MS);
  await prisma.user.update({ where: { id: holder }, data: { plan: "solo", renewsAt: yearEnd } });

  const refused = await redeemCode(holder, code!, now);
  assert.match(refused.conflict ?? "", /Solo until/);
  assert.equal(refused.award, undefined);
  // Nothing was written: the year is untouched and the code is not spent.
  const kept = await prisma.user.findUniqueOrThrow({
    where: { id: holder },
    select: { plan: true, renewsAt: true },
  });
  assert.equal(kept.plan, "solo");
  assert.equal(kept.renewsAt?.getTime(), yearEnd.getTime());
  assert.equal(await prisma.redemption.count({ where: { userId: holder } }), 0);

  // Once the year has ended, the same code goes through.
  await prisma.user.update({ where: { id: holder }, data: { renewsAt: new Date(now.getTime() - 1000) } });
  const redeemed = await redeemCode(holder, code!, now);
  assert.equal(redeemed.award?.plan, "pro");
});
