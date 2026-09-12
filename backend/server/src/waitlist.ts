import { prisma } from "./db.js";

/**
 * The waitlist is the accounts that signed in with GitHub and are not admitted
 * yet (`User.admittedAt`). The gate itself is `auth.ts:authenticate`; this is
 * what `npm run waitlist` uses to let people through.
 */

/** Whom a command acts on: the ones named, the N who waited longest, or everyone. */
export type Pick = { all: true } | { next: number } | { names: string[] };

export function parsePick(args: readonly string[]): Pick | undefined {
  if (args.includes("--all")) return { all: true };
  const at = args.indexOf("--next");
  if (at >= 0) {
    const count = Number(args[at + 1]);
    return Number.isInteger(count) && count > 0 ? { next: count } : undefined;
  }
  return args.length > 0 ? { names: [...args] } : undefined;
}

/** Accounts on the waitlist, oldest first: the order `--next` lets them in. */
export function waitingUsers(pick: Pick) {
  return prisma.user.findMany({
    where: { admittedAt: null, ...("names" in pick ? { githubLogin: { in: pick.names } } : {}) },
    orderBy: { createdAt: "asc" },
    ...("next" in pick ? { take: pick.next } : {}),
    select: { id: true, githubLogin: true, createdAt: true },
  });
}

export async function admitUsers(ids: readonly string[]): Promise<number> {
  const { count } = await prisma.user.updateMany({
    where: { id: { in: [...ids] }, admittedAt: null },
    data: { admittedAt: new Date() },
  });
  return count;
}

/** Back onto the waitlist. Their tokens stay valid and start answering 403. */
export async function revokeUsers(logins: readonly string[]): Promise<number> {
  const { count } = await prisma.user.updateMany({
    where: { githubLogin: { in: [...logins] }, admittedAt: { not: null } },
    data: { admittedAt: null },
  });
  return count;
}
