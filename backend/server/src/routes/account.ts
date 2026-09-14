import type { FastifyInstance } from "fastify";
import {
  SPEND_WEEKS,
  avatarUrl,
  countFindings,
  cycleWindow,
  daysLeft,
  remaining,
  spendSince,
  spendSummary,
} from "../account.js";
import type { RunSignals } from "../account.js";
import { authenticate, reposOf, uploadedRepos } from "../auth.js";
import { accountFor, creditBalance, poolUsage } from "../billing.js";
import { agentsSeen } from "../dashboard.js";
import { prisma } from "../db.js";

/**
 * The account screen. Counted over the pool's repositories (`auth.ts:reposOf`),
 * the scope the gate spends in, so a pull request no session of this account was
 * analysed in is not counted here either — the numbers beside the meter cannot
 * be wider than the meter.
 *
 * Two questions, two scopes, and the screen says which is which. "What is left
 * this month" is the cycle (`cycleWindow`) — the only number that can answer
 * whether the next push will still be analysed. "What has this cost" is the
 * spend window, twelve weeks, labelled. Lifetime totals were neither: they grow
 * forever and decide nothing.
 */

/** Runs whose only job here is to be counted: nothing but the signal array is read. */
const RUN_FIELDS = {
  repoFullName: true,
  prNumber: true,
  createdAt: true,
  signals: true,
} as const;

/**
 * Pull requests analysed in the window, and the findings standing on them right
 * now. `since` left out means the whole table.
 *
 * Two queries, because a finding is a row inside `Analysis.signals` and SQL is
 * only asked which run is the newest per pull request. Everything older is left
 * in the table: the same signal appears in every run after the one that found
 * it, and summing runs would multiply the counter by the number of pushes.
 *
 * ponytail: one row per pull request is still read to measure its signal array.
 * `SELECT DISTINCT ON ("repoFullName", "prNumber") jsonb_array_length(signals)`
 * would do it without leaving the database — worth writing when an account's
 * pull requests outgrow a single page of rows.
 */
export async function prCounts(
  repos: string[],
  since?: Date,
): Promise<{ prs: number; findings: number }> {
  if (repos.length === 0) return { prs: 0, findings: 0 };

  // An errored run computed nothing, so it never stands for a pull request —
  // the same exclusion `dashboard.ts:latestPerPr` makes.
  const where = {
    repoFullName: { in: repos },
    // Neither of these analysed anything: an error computed nothing and a run
    // over the plan limit never started (`billing.ts`).
    outcome: { notIn: ["error", "over_limit"] },
    ...(since ? { createdAt: { gte: since } } : {}),
  };
  const groups = await prisma.analysis.groupBy({
    by: ["repoFullName", "prNumber"],
    where,
    _max: { createdAt: true },
  });
  if (groups.length === 0) return { prs: 0, findings: 0 };

  const latest = groups
    .map((group) => group._max.createdAt)
    .filter((at): at is Date => at !== null);
  // A timestamp can belong to two pull requests at once, so this can return a
  // row that is not the newest of its own; `countFindings` keeps the newest per
  // pull request, and every pull request's newest is in the set by construction.
  const runs: RunSignals[] = await prisma.analysis.findMany({
    where: { ...where, createdAt: { in: latest } },
    select: RUN_FIELDS,
  });

  return { prs: groups.length, findings: countFindings(runs) };
}

export async function registerAccountRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/account", { onRequest: authenticate }, async (request) => {
    const userId = request.auth!.userId;
    const now = new Date();
    const cycle = cycleWindow(now);

    const [user, uploaded, billing] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { createdAt: true, renewsAt: true },
      }),
      uploadedRepos(userId),
      accountFor(userId),
    ]);
    const tier = billing.tier;
    // A seat counts what the pool has spent, not what this person has: the
    // allowance is shared, so a counter of one's own share would run out at a
    // moment nothing actually stops. Outside a workspace the pool is one person.
    const poolRepos = await reposOf(billing.memberIds);

    const [counts, analyses, credits, sessions, agents, spendRows] = await Promise.all([
      prCounts(poolRepos, cycle.start),
      poolUsage(billing, cycle.start),
      creditBalance(billing.memberIds),
      prisma.session.count({ where: { userId, createdAt: { gte: cycle.start } } }),
      prisma.session.findMany({
        where: { userId },
        distinct: ["agent"],
        select: { agent: true },
      }),
      poolRepos.length === 0
        ? []
        : prisma.analysis.findMany({
            where: { repoFullName: { in: poolRepos }, createdAt: { gte: spendSince(now) } },
            select: {
              outcome: true,
              costUsd: true,
              tokensIn: true,
              tokensOut: true,
              durationMs: true,
            },
          }),
    ]);

    return {
      profile: {
        login: request.auth!.githubLogin,
        githubId: request.auth!.githubId,
        avatarUrl: avatarUrl(request.auth!.githubId),
        // The account row is gone only if it was deleted mid-request; the token
        // that got here belonged to it.
        since: user?.createdAt.toISOString() ?? null,
      },
      plan: {
        tier,
        /**
         * One credit is one analysis past the plan's allowance — the same unit
         * the meter below counts, so the two numbers add up on the screen
         * instead of needing a conversion nobody can check.
         */
        credits,
        /** Seats sharing this pool. 1 outside a workspace, and the screen says so only above it. */
        seats: billing.seats,
        renewsAt: user?.renewsAt?.toISOString() ?? null,
        daysLeft: daysLeft(user?.renewsAt ?? null, now),
      },
      cycle: {
        start: cycle.start.toISOString(),
        /** The month boundary, not the plan's renewal — see `cycleWindow`. */
        resetsAt: cycle.end.toISOString(),
        resetsInDays: daysLeft(cycle.end, now),
        /**
         * The enforced number, and therefore the one the meter draws. Pull
         * requests are what the plan is sold in, but what the cascade counts
         * before it spends anything is paid model runs (`billing.ts`), so a
         * countdown of pull requests would run out at a different moment than
         * the analysis that actually stops.
         */
        analyses: {
          used: analyses,
          limit: billing.analyses,
          left: remaining(billing.analyses, analyses),
        },
        prs: counts.prs,
        findings: counts.findings,
        sessions,
      },
      // Named, not readable: the screen's "has this account started" is
      // answered by uploads, and a first pull request may not be analysed yet.
      repos: uploaded.length,
      agents: agentsSeen(agents),
      spend: spendSummary(spendRows, SPEND_WEEKS),
    };
  });
}
