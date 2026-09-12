import type { FastifyInstance } from "fastify";
import {
  SPEND_WEEKS,
  avatarUrl,
  countFindings,
  daysLeft,
  numericCost,
  parseTier,
  spendSince,
  spendSummary,
} from "../account.js";
import type { RunSignals } from "../account.js";
import { authenticate, userRepos } from "../auth.js";
import { agentsSeen } from "../dashboard.js";
import { prisma } from "../db.js";

/**
 * The account screen. Scoped like every other authenticated read: `userRepos`
 * is the only link between a person and a repository, so a pull request nobody
 * on this account uploaded a session for is not counted here either.
 *
 * The counters say "since you signed up", so they are asked of SQL rather than
 * computed over the recent rows the dashboard scans (`HISTORY_SCAN`): a lifetime
 * number quietly capped at the last 500 analyses would be a lie with a decimal
 * point. The spend is the one window on the screen, and it is labelled.
 */

/** Runs whose only job here is to be counted: nothing but the signal array is read. */
const RUN_FIELDS = {
  repoFullName: true,
  prNumber: true,
  createdAt: true,
  signals: true,
} as const;

/**
 * Pull requests this account has had analysed, and the findings standing on
 * them right now.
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
export async function prCounts(repos: string[]): Promise<{ prs: number; findings: number }> {
  if (repos.length === 0) return { prs: 0, findings: 0 };

  // An errored run computed nothing, so it never stands for a pull request —
  // the same exclusion `dashboard.ts:latestPerPr` makes.
  const where = { repoFullName: { in: repos }, outcome: { not: "error" } };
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

    const [user, repos] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { createdAt: true, plan: true, balanceUsd: true, renewsAt: true },
      }),
      userRepos(userId),
    ]);

    const [counts, sessions, agents, spendRows] = await Promise.all([
      prCounts(repos),
      prisma.session.count({ where: { userId } }),
      prisma.session.findMany({
        where: { userId },
        distinct: ["agent"],
        select: { agent: true },
      }),
      repos.length === 0
        ? []
        : prisma.analysis.findMany({
            where: { repoFullName: { in: repos }, createdAt: { gte: spendSince(now) } },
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
        tier: parseTier(user?.plan),
        // Decimal stops here: `JSON.stringify` renders it as an object.
        balanceUsd: user?.balanceUsd == null ? null : numericCost(user.balanceUsd),
        renewsAt: user?.renewsAt?.toISOString() ?? null,
        daysLeft: daysLeft(user?.renewsAt ?? null, now),
      },
      usage: {
        repos: repos.length,
        prs: counts.prs,
        findings: counts.findings,
        sessions,
        agents: agentsSeen(agents),
      },
      spend: spendSummary(spendRows, SPEND_WEEKS),
    };
  });
}
