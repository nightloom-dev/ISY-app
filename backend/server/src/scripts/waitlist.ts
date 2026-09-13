/**
 * Who is on the waitlist, and letting them in (`auth.ts:authenticate`).
 *
 *   npm run waitlist -w isy-server -- list
 *   npm run waitlist -w isy-server -- admit <login…> | --next N | --all
 *   npm run waitlist -w isy-server -- revoke <login…>
 *
 * `--dry-run` prints what would change and changes nothing. In production the
 * same command runs inside the container: `docker compose -f /opt/isy/docker-compose.prod.yml exec backend npm run waitlist -w isy-server -- …`.
 */
import "dotenv/config";
import { prisma } from "../db.js";
import { admitUsers, parsePick, revokeUsers, waitingUsers } from "../waitlist.js";

const USAGE = `usage: npm run waitlist -w isy-server -- <command> [--dry-run]
  list
  admit  <login…> | --next N | --all
  revoke <login…>`;

const when = (date: Date): string => date.toISOString().slice(0, 16).replace("T", " ");

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const dryRun = rest.includes("--dry-run");
  const pick = parsePick(rest.filter((arg) => arg !== "--dry-run"));

  if (command === "list") {
    const users = await waitingUsers({ all: true });
    console.log(`Waiting: ${users.length}`);
    for (const user of users) console.log(`  ${when(user.createdAt)}  ${user.githubLogin}`);
    return;
  }

  if (command === "admit" && pick) {
    const users = await waitingUsers(pick);
    if ("names" in pick) {
      const found = users.map((user) => user.githubLogin);
      for (const name of pick.names) if (!found.includes(name)) console.log(`not waiting: ${name}`);
    }
    for (const user of users) console.log(`${dryRun ? "would admit" : "admit"} ${user.githubLogin}`);
    if (!dryRun) console.log(`admitted: ${await admitUsers(users.map((user) => user.id))}`);
    return;
  }

  if (command === "revoke" && pick && "names" in pick) {
    if (dryRun) {
      console.log(`would put back on the waitlist: ${pick.names.join(", ")}`);
      return;
    }
    console.log(`back on the waitlist: ${await revokeUsers(pick.names)}`);
    return;
  }

  console.error(USAGE);
  process.exitCode = 1;
}

await main();
await prisma.$disconnect();
