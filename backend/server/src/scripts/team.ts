/**
 * Workspaces: seats that share one pool of analyses (`billing.ts`).
 *
 *   npm run team -w isy-server -- list
 *   npm run team -w isy-server -- create <name> <owner-login>
 *   npm run team -w isy-server -- add    <name> <login…>
 *   npm run team -w isy-server -- remove <login…>
 *
 * Seats are sold through the provider (`billing.ts:applyPurchase` makes the
 * workspace, owner only); who sits in them is set here, by hand, because there
 * is no screen to invite anyone. In production, inside the backend container:
 * `docker exec isy-backend-1 npm run team -w isy-server -- …`
 */
import "dotenv/config";
import { PLANS } from "../account.js";
import type { Tier } from "../account.js";
import { prisma } from "../db.js";

const USAGE = `usage: npm run team -w isy-server -- <command>
  list
  create <name> <owner-login>
  add    <name> <login…>
  remove <login…>`;

async function workspaceByName(name: string) {
  return prisma.workspace.findFirst({
    where: { name },
    include: { members: { include: { user: { select: { githubLogin: true } } } } },
  });
}

async function usersByLogin(logins: readonly string[]): Promise<{ id: string; githubLogin: string }[]> {
  const users = await prisma.user.findMany({
    where: { githubLogin: { in: [...logins] } },
    select: { id: true, githubLogin: true },
  });
  const found = users.map((user) => user.githubLogin);
  for (const login of logins) if (!found.includes(login)) console.error(`no such account: ${login}`);
  return users;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);

  if (command === "list") {
    const workspaces = await prisma.workspace.findMany({
      include: { members: { include: { user: { select: { githubLogin: true } } } } },
      orderBy: { createdAt: "asc" },
    });
    console.log(`Workspaces: ${workspaces.length}`);
    for (const workspace of workspaces) {
      const seats = workspace.seats ?? workspace.members.length;
      const plan = PLANS[workspace.plan as Tier] ?? PLANS.free;
      const until = workspace.renewsAt ? `until ${workspace.renewsAt.toISOString().slice(0, 10)}` : "no end";
      console.log(
        `  ${workspace.name} (${workspace.plan}, ${until}) — ${seats} seat(s), ${workspace.members.length} taken, ${plan.analyses * seats} analyses/cycle`,
      );
      for (const seat of workspace.members) {
        console.log(`      ${seat.role.padEnd(6)} ${seat.user.githubLogin}`);
      }
    }
    return;
  }

  if (command === "create" && rest.length === 2) {
    const [name, ownerLogin] = rest;
    const [owner] = await usersByLogin([ownerLogin!]);
    if (!owner) {
      process.exitCode = 1;
      return;
    }
    if (await workspaceByName(name!)) {
      console.error(`a workspace named ${name} already exists`);
      process.exitCode = 1;
      return;
    }
    const workspace = await prisma.workspace.create({
      data: { name: name!, members: { create: { userId: owner.id, role: "owner" } } },
    });
    console.log(`created ${workspace.name}, owner ${owner.githubLogin}`);
    return;
  }

  if (command === "add" && rest.length >= 2) {
    const [name, ...logins] = rest;
    const workspace = await workspaceByName(name!);
    if (!workspace) {
      console.error(`no such workspace: ${name}`);
      process.exitCode = 1;
      return;
    }
    for (const user of await usersByLogin(logins)) {
      // One seat per person, anywhere (`schema.prisma`): moving someone means
      // their old workspace loses the seat, which is the honest reading of it.
      await prisma.membership.upsert({
        where: { userId: user.id },
        create: { userId: user.id, workspaceId: workspace.id },
        update: { workspaceId: workspace.id },
      });
      console.log(`${user.githubLogin} → ${workspace.name}`);
    }
    return;
  }

  if (command === "remove" && rest.length >= 1) {
    for (const user of await usersByLogin(rest)) {
      const removed = await prisma.membership.deleteMany({ where: { userId: user.id } });
      console.log(`${user.githubLogin}: ${removed.count === 0 ? "had no seat" : "seat removed"}`);
    }
    return;
  }

  console.error(USAGE);
  process.exitCode = 1;
}

await main();
await prisma.$disconnect();
