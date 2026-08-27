import { prisma } from "../db.js";
import { prKey } from "../dashboard.js";
import { installationOctokit, splitRepo } from "../github.js";
import type { PrState } from "../webhooks.js";

/**
 * Fills in the state of pull requests analysed before ISY started listening for
 * `closed` events, and of any closed while it was down.
 *
 * Only non-open states are written. A missing row already means open
 * (`dashboard.ts:stateOf`), so persisting one would buy nothing and would cost
 * the repair: with a row in place a rerun would skip the pull request, and a
 * close missed during downtime would stay missed. Leaving open ones out keeps
 * every rerun self-repairing, at one API call per still-open pull request.
 *
 * The installation id is not on the analysis; it comes off the job that created
 * it. Jobs are kept after they finish, so every analysed repository has one.
 *
 * Run with: npm run backfill-pr-state -- [--dry-run]
 */
async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");

  const [analysed, known, jobs] = await Promise.all([
    prisma.analysis.findMany({
      distinct: ["repoFullName", "prNumber"],
      select: { repoFullName: true, prNumber: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.prState.findMany({ select: { repoFullName: true, prNumber: true } }),
    prisma.job.findMany({
      where: { kind: "analyze_pr" },
      select: { payload: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  // Newest job first, so `set` leaves the most recent installation per repository.
  const installations = new Map<string, number>();
  for (const job of jobs) {
    const payload = job.payload as { repoFullName?: string; installationId?: number } | null;
    if (typeof payload?.repoFullName !== "string" || typeof payload.installationId !== "number") continue;
    if (!installations.has(payload.repoFullName)) installations.set(payload.repoFullName, payload.installationId);
  }

  const seen = new Set(known.map((row) => prKey(row.repoFullName, row.prNumber)));
  const todo = analysed.filter((row) => !seen.has(prKey(row.repoFullName, row.prNumber)));

  let stillOpen = 0;
  let written = 0;
  let skipped = 0;

  for (const { repoFullName, prNumber } of todo) {
    const installationId = installations.get(repoFullName);
    if (installationId === undefined) {
      console.log(`${repoFullName}#${prNumber}: no job holds an installation id, skipped`);
      skipped += 1;
      continue;
    }

    const [owner, repo] = splitRepo(repoFullName);

    let state: PrState;
    try {
      const octokit = await installationOctokit(installationId);
      const { data } = await octokit.pulls.get({ owner, repo, pull_number: prNumber });
      state = data.merged_at ? "merged" : data.state === "closed" ? "closed" : "open";
    } catch (cause) {
      // A deleted pull request or a revoked installation is not a reason to stop.
      console.log(`${repoFullName}#${prNumber}: ${(cause as Error).message}`);
      skipped += 1;
      continue;
    }

    if (state === "open") {
      stillOpen += 1;
      continue;
    }

    written += 1;
    if (dryRun) {
      console.log(`${repoFullName}#${prNumber}: ${state}`);
      continue;
    }
    await prisma.prState.upsert({
      where: { repoFullName_prNumber: { repoFullName, prNumber } },
      create: { repoFullName, prNumber, state },
      update: { state },
    });
  }

  console.log(
    `${todo.length} pull requests without a state: ${written} ${dryRun ? "would be written" : "written"}, ` +
      `${stillOpen} still open, ${skipped} skipped`,
  );
}

await main();
await prisma.$disconnect();
