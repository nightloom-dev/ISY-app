import type { FastifyInstance } from "fastify";
import { authenticate, userRepos } from "../auth.js";
import {
  HISTORY_SCAN,
  activePrs,
  agentsSeen,
  archivedPrs,
  hotSpots,
  logbookRows,
  prKey,
  repoList,
  terminalNotes,
} from "../dashboard.js";
import type { AnalysisRow, PrStates, SessionRow } from "../dashboard.js";
import { prisma } from "../db.js";
import { fetchRepoConfigFile, installationOctokit } from "../github.js";
import {
  CATEGORIES,
  DEFAULT_CONFIG,
  narrow,
  parseUserSettings,
  serializeRepoConfig,
} from "../repo-config.js";
import type { RepoConfig } from "../repo-config.js";
import type { PrState } from "../webhooks.js";
import { webhookHealth } from "./webhooks.js";

const ANALYSIS_FIELDS = {
  id: true,
  repoFullName: true,
  prNumber: true,
  prTitle: true,
  prBranch: true,
  sessionIds: true,
  outcome: true,
  signals: true,
  createdAt: true,
} as const;

const HOT_SPOT_WINDOW_DAYS = 7;
const HISTORY_PAGE = 20;
const MAX_HISTORY_PAGE = 100;
/** A webhook this old means GitHub stopped talking to us, not that it is quiet. */
const WEBHOOK_DOWN_MS = 7 * 24 * 60 * 60 * 1000;
const WEBHOOK_DEGRADED_MS = 24 * 60 * 60 * 1000;

async function recentAnalyses(repos: string[], take = HISTORY_SCAN): Promise<AnalysisRow[]> {
  if (repos.length === 0) return [];
  return prisma.analysis.findMany({
    where: { repoFullName: { in: repos } },
    orderBy: { createdAt: "desc" },
    take,
    select: ANALYSIS_FIELDS,
  });
}

/**
 * The sessions those analyses were built from, by id. One query for the whole
 * page rather than one per row: the agent badge and the duration column both
 * need them.
 */
async function sessionsFor(rows: readonly AnalysisRow[]): Promise<Map<string, SessionRow>> {
  const ids = [...new Set(rows.flatMap((row) => row.sessionIds))];
  if (ids.length === 0) return new Map();
  const sessions = await prisma.session.findMany({
    where: { id: { in: ids } },
    select: { id: true, agent: true, startedAt: true, endedAt: true },
  });
  return new Map(sessions.map((session) => [session.id, session]));
}

/**
 * Closed and merged pull requests, as `repo#number` keys. One query for the
 * whole page: the table only holds pull requests that stopped being open, so
 * scoping it to the user's repositories is bound enough without a per-row `in`.
 */
async function prStates(repos: readonly string[]): Promise<PrStates> {
  if (repos.length === 0) return new Map();
  const rows = await prisma.prState.findMany({
    where: { repoFullName: { in: [...repos] } },
    select: { repoFullName: true, prNumber: true, state: true },
  });
  return new Map(rows.map((row) => [prKey(row.repoFullName, row.prNumber), row.state as PrState]));
}

/** Pull requests with work in flight (FRONT-BACK D3), as `repo#number` keys. */
async function queuedPrs(): Promise<Set<string>> {
  const jobs = await prisma.job.findMany({
    where: { kind: "analyze_pr", status: { in: ["pending", "running"] } },
    select: { payload: true },
  });

  const keys = new Set<string>();
  for (const job of jobs) {
    const payload = job.payload as { repoFullName?: string; prNumber?: number } | null;
    if (typeof payload?.repoFullName === "string" && typeof payload.prNumber === "number") {
      keys.add(prKey(payload.repoFullName, payload.prNumber));
    }
  }
  return keys;
}

function webhookStatus(lastAt: Date | undefined): "live" | "degraded" | "down" {
  if (!lastAt) return "down";
  const age = Date.now() - lastAt.getTime();
  if (age > WEBHOOK_DOWN_MS) return "down";
  // A rejected signature means something is misconfigured only if nothing has
  // been accepted since — the endpoint is public, so a stranger's bad POST is
  // not news about our GitHub App.
  const rejectedAt = webhookHealth.rejectedAt;
  if (age > WEBHOOK_DEGRADED_MS || (rejectedAt && rejectedAt > lastAt)) return "degraded";
  return "live";
}

/**
 * The installation that last analysed this repository.
 *
 * ponytail: there is no `Installation` table yet, so the id is recovered from
 * the job that carried it — the same lookup `scripts/backfill-pr-state.ts` does.
 * A repository whose jobs have been pruned reads as "unavailable" rather than
 * wrong. Goes away with the installation table `userRepos` is also waiting on.
 */
async function installationFor(repoFullName: string): Promise<number | undefined> {
  const job = await prisma.job.findFirst({
    where: { kind: "analyze_pr", payload: { path: ["repoFullName"], equals: repoFullName } },
    orderBy: { createdAt: "desc" },
    select: { payload: true },
  });
  const payload = job?.payload as { installationId?: number } | null | undefined;
  return typeof payload?.installationId === "number" ? payload.installationId : undefined;
}

/**
 * Everything the dashboard reads. Scoped by `userRepos`: a repository this user
 * never uploaded a session for is not theirs to look at.
 */
export async function registerDashboardRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/prs", { onRequest: authenticate }, async (request) => {
    const repos = await userRepos(request.auth!.userId);
    const rows = await recentAnalyses(repos);
    const [sessions, queued, states] = await Promise.all([
      sessionsFor(rows),
      queuedPrs(),
      prStates(repos),
    ]);
    return { prs: activePrs(rows, sessions, queued, states) };
  });

  /**
   * What `isy notes` prints in the terminal: the same findings as the sticky
   * comment, each already written as a task for a coding agent. The comment is
   * on GitHub and the session that earned it is over, so this is the shortest
   * path from "ISY said something" to an agent fixing it on the branch it is
   * about.
   *
   * Scoped like the rest of the dashboard, and answered from `Analysis.signals`
   * alone — no transcript is read, so it stays cheap enough to run per commit.
   */
  app.get<{ Querystring: { repo: string; branch?: string; pr?: number } }>(
    "/api/v1/notes",
    {
      onRequest: authenticate,
      schema: {
        querystring: {
          type: "object",
          required: ["repo"],
          properties: {
            repo: { type: "string" },
            branch: { type: "string" },
            pr: { type: "integer", minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const { repo, branch, pr } = request.query;
      const repos = await userRepos(request.auth!.userId);
      if (!repos.includes(repo)) return reply.code(404).send({ error: `no sessions for ${repo}` });

      // An explicit pull request wins over the branch: `--pr` is how the caller
      // says the checkout has moved on and the branch no longer identifies it.
      const row = await prisma.analysis.findFirst({
        where: {
          repoFullName: repo,
          outcome: { not: "error" },
          ...(pr !== undefined ? { prNumber: pr } : branch ? { prBranch: branch } : {}),
        },
        orderBy: { createdAt: "desc" },
        select: ANALYSIS_FIELDS,
      });

      if (!row) {
        const where = pr !== undefined ? `#${pr}` : branch ? `branch ${branch}` : "any pull request";
        return reply.code(404).send({ error: `no analysis for ${repo} ${where}` });
      }

      return {
        repo: row.repoFullName,
        prNumber: row.prNumber,
        branch: row.prBranch,
        analysisId: row.id,
        notes: terminalNotes(row),
      };
    },
  );

  /**
   * The repository's `.isy.yml` beside the account's own settings, and what the
   * two come to together (§10). Only the web has room to show this, and it is
   * the one place the narrowing rule explains itself: a personal setting that
   * is looser than the file changes nothing, and the effective column says so.
   *
   * The account layer is applied here rather than in the browser, so `narrow`
   * stays the single description of how the two combine.
   */
  app.get<{ Querystring: { repo: string } }>(
    "/api/v1/repo-config",
    {
      onRequest: authenticate,
      schema: {
        querystring: {
          type: "object",
          required: ["repo"],
          properties: { repo: { type: "string" } },
        },
      },
    },
    async (request, reply) => {
      const { repo } = request.query;
      const repos = await userRepos(request.auth!.userId);
      if (!repos.includes(repo)) return reply.code(404).send({ error: `no sessions for ${repo}` });

      const [installationId, row] = await Promise.all([
        installationFor(repo),
        prisma.user.findUnique({
          where: { id: request.auth!.userId },
          select: { settings: true },
        }),
      ]);

      let file: { raw: string | null; config: RepoConfig } | undefined;
      if (installationId !== undefined) {
        try {
          const octokit = await installationOctokit(installationId);
          // No ref: the default branch. A pull request is judged by the file on
          // its own branch (§10), but the branch to show a person is the trunk.
          file = await fetchRepoConfigFile(octokit, repo, undefined, app.log);
        } catch (cause) {
          // A revoked installation, or no GitHub App configured on this host.
          // The account's own settings are still worth showing.
          app.log.warn({ err: cause, repo }, "could not read .isy.yml for the settings screen");
        }
      }

      const config = file?.config ?? DEFAULT_CONFIG;
      return {
        repo,
        // `defaults` is a repository with no file; `unavailable` is one we could
        // not ask about, which is not the same claim.
        source: file === undefined ? "unavailable" : file.raw === null ? "defaults" : "file",
        raw: file?.raw ?? null,
        config: serializeRepoConfig(config),
        effective: serializeRepoConfig(narrow(config, parseUserSettings(row?.settings, app.log))),
        categories: CATEGORIES,
      };
    },
  );

  app.get("/api/v1/repos", { onRequest: authenticate }, async (request) => {
    const repos = await userRepos(request.auth!.userId);
    const rows = await recentAnalyses(repos);
    const [sessions, queued, states] = await Promise.all([
      sessionsFor(rows),
      queuedPrs(),
      prStates(repos),
    ]);
    return { repos: repoList(repos, activePrs(rows, sessions, queued, states)) };
  });

  app.get<{ Querystring: { limit?: number; offset?: number } }>(
    "/api/v1/history",
    {
      onRequest: authenticate,
      schema: {
        querystring: {
          type: "object",
          properties: {
            limit: { type: "integer", minimum: 1, maximum: MAX_HISTORY_PAGE },
            offset: { type: "integer", minimum: 0 },
          },
        },
      },
    },
    async (request) => {
      const repos = await userRepos(request.auth!.userId);
      if (repos.length === 0) return { rows: [], total: 0 };

      const limit = request.query.limit ?? HISTORY_PAGE;
      const offset = request.query.offset ?? 0;

      // Paged here rather than by `skip`/`take`: the archive counts pull
      // requests, and SQL would count runs (`archivedPrs`). Only the page's
      // sessions are fetched — the rest are needed by nothing.
      const [rows, states] = await Promise.all([recentAnalyses(repos), prStates(repos)]);
      const archived = archivedPrs(rows, states);
      const page = archived.slice(offset, offset + limit);

      return {
        rows: logbookRows(page, await sessionsFor(page), states),
        total: archived.length,
      };
    },
  );

  app.get<{ Querystring: { window?: string } }>(
    "/api/v1/hotspots",
    { onRequest: authenticate },
    async (request) => {
      const repos = await userRepos(request.auth!.userId);
      if (repos.length === 0) return { items: [], sessions: 0 };

      // `week` is the only window the design asks for; anything else means the
      // same thing until a second one exists.
      const since = new Date(Date.now() - HOT_SPOT_WINDOW_DAYS * 24 * 60 * 60 * 1000);
      const rows = await prisma.analysis.findMany({
        where: { repoFullName: { in: repos }, createdAt: { gte: since } },
        orderBy: { createdAt: "desc" },
        take: HISTORY_SCAN,
        select: ANALYSIS_FIELDS,
      });
      return hotSpots(rows);
    },
  );

  app.get("/api/v1/system", { onRequest: authenticate }, async (request) => {
    const userId = request.auth!.userId;
    const [repos, sessions] = await Promise.all([
      userRepos(userId),
      prisma.session.findMany({
        where: { userId },
        distinct: ["agent"],
        select: { id: true, agent: true, startedAt: true, endedAt: true },
      }),
    ]);

    return {
      webhook: webhookStatus(webhookHealth.lastAt),
      lastSyncAt: webhookHealth.lastAt?.toISOString() ?? null,
      connectedRepos: repos.length,
      agentsSeen: agentsSeen(sessions),
    };
  });
}
