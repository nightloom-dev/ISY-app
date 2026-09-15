/**
 * Payments: what an account was charged, and the referral share that follows
 * from it (`billing.ts:payReferrer`).
 *
 *   npm run payments -w isy-server -- list         <login> [n]
 *   npm run payments -w isy-server -- credits      <login> <n> <usd> [note…]
 *   npm run payments -w isy-server -- subscription <login> <tier> <days> <usd> [note…]
 *
 * This is the payment provider until there is one: the same two functions a
 * webhook will call, behind a command instead of an HTTP route. Which is why
 * selling credits here is not the same as `npm run credits -- grant` — that one
 * is a gift, writes no `Payment`, and pays nobody a share. Money moved or it
 * did not, and only one of those earns a referral anything.
 *
 * In production, inside the backend container:
 * `docker exec isy-backend-1 npm run payments -w isy-server -- …`
 */
import "dotenv/config";
import { parseTier } from "../account.js";
import { extendPlan, grantCredits, recordPayment } from "../billing.js";
import { prisma } from "../db.js";

const USAGE = `usage: npm run payments -w isy-server -- <command>
  list         <login> [n]
  credits      <login> <n> <usd> [note…]
  subscription <login> <tier> <days> <usd> [note…]`;

const when = (date: Date): string => date.toISOString().slice(0, 16).replace("T", " ");

async function userByLogin(login: string): Promise<{ id: string; githubLogin: string } | null> {
  const users = await prisma.user.findMany({
    where: { githubLogin: login },
    select: { id: true, githubLogin: true },
  });
  if (users.length > 1) console.error(`several accounts named ${login}, using the first`);
  return users[0] ?? null;
}

function money(value: string | undefined): number {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("the amount must be a positive number of dollars");
  return amount;
}

function whole(value: string | undefined, what: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw new Error(`${what} must be a positive whole number`);
  return number;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const [login] = rest;
  if (!command || !login) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }

  const user = await userByLogin(login);
  if (!user) {
    console.error(`no such account: ${login}`);
    process.exitCode = 1;
    return;
  }

  if (command === "list") {
    const payments = await prisma.payment.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: Number(rest[1]) > 0 ? Number(rest[1]) : 20,
    });
    console.log(`${login}: ${payments.length} payment(s)`);
    for (const payment of payments) {
      const paid = payment.referralPaidAt ? "referral paid" : "";
      console.log(
        `  ${when(payment.createdAt)}  $${payment.amountUsd.toString().padStart(7)}  ` +
          `${payment.kind.padEnd(12)} ${payment.note ?? ""} ${paid}`.trimEnd(),
      );
    }
    return;
  }

  if (command === "credits" && rest.length >= 3) {
    const credits = whole(rest[1], "the number of credits");
    const amount = money(rest[2]);
    const note = rest.slice(3).join(" ");
    const { referralCredits } = await recordPayment(
      user.id,
      "credits",
      amount,
      note || `${credits} credits`,
    );
    const balance = await grantCredits(user.id, credits, note || undefined, "purchase");
    console.log(`${login}: +${credits} credits for $${amount.toFixed(2)}, balance ${balance}`);
    if (referralCredits > 0) console.log(`  referrer paid ${referralCredits} credits`);
    return;
  }

  if (command === "subscription" && rest.length >= 4) {
    const tier = parseTier(rest[1]);
    if (tier === "free") throw new Error("the plan must be solo, pro or team");
    const days = whole(rest[2], "the number of days");
    const amount = money(rest[3]);
    const note = rest.slice(4).join(" ");
    const { referralCredits } = await recordPayment(
      user.id,
      "subscription",
      amount,
      note || `${tier}, ${days} days`,
    );
    const until = await extendPlan(user.id, tier, days);
    console.log(`${login}: ${tier} until ${when(until)} for $${amount.toFixed(2)}`);
    if (referralCredits > 0) console.log(`  referrer paid ${referralCredits} credits`);
    return;
  }

  console.error(USAGE);
  process.exitCode = 1;
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
await prisma.$disconnect();
