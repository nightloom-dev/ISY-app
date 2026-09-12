/**
 * Credits: what an account has, where it went, and putting more in.
 *
 *   npm run credits -w isy-server -- balance <login…>
 *   npm run credits -w isy-server -- grant   <login> <n> [note…]
 *   npm run credits -w isy-server -- log     <login> [n]
 *
 * One credit is one paid analysis past the plan's allowance (`billing.ts`).
 * This is the purchase path until a payment provider exists — the ledger is
 * already the real one, so nothing here has to be undone when it does.
 *
 * In production the same command runs inside the backend container:
 * `docker exec isy-backend-1 npm run credits -w isy-server -- …`
 */
import "dotenv/config";
import { creditBalance, grantCredits } from "../billing.js";
import { prisma } from "../db.js";

const USAGE = `usage: npm run credits -w isy-server -- <command>
  balance <login…>
  grant   <login> <n> [note…]
  log     <login> [n]`;

const when = (date: Date): string => date.toISOString().slice(0, 16).replace("T", " ");

async function userByLogin(login: string): Promise<{ id: string; githubLogin: string } | null> {
  const users = await prisma.user.findMany({
    where: { githubLogin: login },
    select: { id: true, githubLogin: true },
  });
  if (users.length > 1) console.error(`several accounts named ${login}, using the first`);
  return users[0] ?? null;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);

  if (command === "balance" && rest.length > 0) {
    for (const login of rest) {
      const user = await userByLogin(login);
      if (!user) {
        console.log(`  ${login}: no such account`);
        continue;
      }
      console.log(`  ${login}: ${await creditBalance([user.id])}`);
    }
    return;
  }

  if (command === "grant" && rest.length >= 2) {
    const [login, amount, ...note] = rest;
    const credits = Number(amount);
    if (!Number.isInteger(credits) || credits === 0) {
      console.error("the amount must be a whole number of credits, and not zero");
      process.exitCode = 1;
      return;
    }
    const user = await userByLogin(login!);
    if (!user) {
      console.error(`no such account: ${login}`);
      process.exitCode = 1;
      return;
    }
    const balance = await grantCredits(user.id, credits, note.join(" ") || undefined);
    console.log(`${login}: ${credits > 0 ? "+" : ""}${credits}, balance ${balance}`);
    return;
  }

  if (command === "log" && rest.length >= 1) {
    const [login, limit] = rest;
    const user = await userByLogin(login!);
    if (!user) {
      console.error(`no such account: ${login}`);
      process.exitCode = 1;
      return;
    }
    const entries = await prisma.creditEntry.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: Number(limit) > 0 ? Number(limit) : 20,
    });
    console.log(`${login}: balance ${await creditBalance([user.id])}`);
    for (const entry of entries) {
      const sign = entry.delta > 0 ? `+${entry.delta}` : String(entry.delta);
      const tail = entry.analysisId ?? entry.note ?? "";
      console.log(`  ${when(entry.createdAt)}  ${sign.padStart(4)}  ${entry.reason.padEnd(7)}${tail}`);
    }
    return;
  }

  console.error(USAGE);
  process.exitCode = 1;
}

await main();
await prisma.$disconnect();
