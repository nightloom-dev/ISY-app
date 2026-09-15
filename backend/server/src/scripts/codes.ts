/**
 * Promotional codes, and the role that may mint them (`codes.ts`).
 *
 *   npm run codes -w isy-server -- list
 *   npm run codes -w isy-server -- new    <admin-login> credits <n> [options] [note…]
 *   npm run codes -w isy-server -- new    <admin-login> plan <tier> <days> [options] [note…]
 *   npm run codes -w isy-server -- revoke <code…>
 *   npm run codes -w isy-server -- admin  [--revoke] <login…>
 *
 *   options: --code <text>   a readable code for a poster, instead of a random one
 *            --max <n>       how many accounts may redeem it in total
 *            --expires <n>   days from now
 *
 * A code names the admin who minted it, here as on the route, so `new` asks for
 * a login and refuses one without the role — an unattributed code is one nobody
 * can ask about when the campaign is over.
 *
 * The role itself is granted only here. That is the whole gate: minting is a
 * route (`routes/codes.ts`), but becoming someone who may mint needs a shell on
 * the server. In production, inside the backend container:
 * `docker exec isy-backend-1 npm run codes -w isy-server -- …`
 */
import "dotenv/config";
import { issueCode } from "../codes.js";
import { prisma } from "../db.js";

const USAGE = `usage: npm run codes -w isy-server -- <command>
  list
  new    <admin-login> credits <n> [--code X] [--max N] [--expires N] [note…]
  new    <admin-login> plan <tier> <days> [--code X] [--max N] [--expires N] [note…]
  revoke <code…>
  admin  [--revoke] <login…>`;

const when = (date: Date): string => date.toISOString().slice(0, 10);

/** `--name value` pulled out of the arguments, leaving the rest as the note. */
function takeFlag(args: string[], name: string): string | undefined {
  const at = args.indexOf(`--${name}`);
  if (at < 0) return undefined;
  const [value] = args.splice(at, 2).slice(1);
  return value;
}

function positive(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw new Error(`--${name} takes a positive whole number`);
  return number;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);

  if (command === "list") {
    const codes = await prisma.promoCode.findMany({
      where: { kind: "promo" },
      orderBy: { createdAt: "desc" },
      include: {
        createdBy: { select: { githubLogin: true } },
        _count: { select: { redemptions: true } },
      },
    });
    console.log(`Codes: ${codes.length}`);
    for (const code of codes) {
      const worth =
        code.grant === "credits" ? `${code.credits} credits` : `${code.plan} for ${code.days}d`;
      const used = `${code._count.redemptions}${code.maxRedemptions ? `/${code.maxRedemptions}` : ""}`;
      const state = code.revokedAt
        ? "revoked"
        : code.expiresAt && code.expiresAt <= new Date()
          ? "expired"
          : "live";
      console.log(
        `  ${code.code.padEnd(14)} ${worth.padEnd(18)} ${used.padStart(7)}  ${state.padEnd(7)}` +
          ` by ${code.createdBy.githubLogin}${code.note ? ` — ${code.note}` : ""}`,
      );
    }
    return;
  }

  if (command === "new" && rest.length >= 3) {
    const args = [...rest];
    const codeText = takeFlag(args, "code");
    const maxRedemptions = positive(takeFlag(args, "max"), "max");
    const expiresInDays = positive(takeFlag(args, "expires"), "expires");

    const [login, grant, ...tail] = args;
    const admin = await prisma.user.findFirst({
      where: { githubLogin: login },
      select: { id: true, role: true },
    });
    if (!admin) {
      console.error(`no such account: ${login}`);
      process.exitCode = 1;
      return;
    }
    if (admin.role !== "admin") {
      console.error(`${login} is not an admin — run: codes admin ${login}`);
      process.exitCode = 1;
      return;
    }

    const spec =
      grant === "plan"
        ? { grant: "plan" as const, plan: tail[0], days: Number(tail[1]), note: tail.slice(2).join(" ") }
        : { grant: "credits" as const, credits: Number(tail[0]), note: tail.slice(1).join(" ") };

    const result = await issueCode(admin.id, {
      ...spec,
      note: spec.note || undefined,
      code: codeText,
      maxRedemptions,
      expiresInDays,
    });
    if (result.error) {
      console.error(result.error);
      process.exitCode = 1;
      return;
    }
    console.log(result.code);
    return;
  }

  if (command === "revoke" && rest.length >= 1) {
    for (const typed of rest) {
      // Revoked, not deleted: the redemptions that already happened are the
      // record of what the campaign was worth, and the foreign key would take
      // them with it.
      const { count } = await prisma.promoCode.updateMany({
        where: { code: typed.trim().toUpperCase(), revokedAt: null },
        data: { revokedAt: new Date() },
      });
      console.log(`  ${typed}: ${count === 0 ? "no such live code" : "revoked"}`);
    }
    return;
  }

  if (command === "admin" && rest.length >= 1) {
    const revoke = rest.includes("--revoke");
    const logins = rest.filter((arg) => arg !== "--revoke");
    if (logins.length === 0) {
      console.error(USAGE);
      process.exitCode = 1;
      return;
    }
    const { count } = await prisma.user.updateMany({
      where: { githubLogin: { in: logins } },
      data: { role: revoke ? "user" : "admin" },
    });
    console.log(`${count} account(s) now ${revoke ? "user" : "admin"}`);
    const admins = await prisma.user.findMany({
      where: { role: "admin" },
      select: { githubLogin: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    });
    for (const one of admins) console.log(`  admin  ${one.githubLogin}  since ${when(one.createdAt)}`);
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
