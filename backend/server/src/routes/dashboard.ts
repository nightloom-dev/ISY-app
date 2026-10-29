import type { FastifyInstance } from "fastify";
import { visibleRepos, windowDaysFor } from "../account.js";
import { authenticate, requirePaid, userRepos, userTier } from "../auth.js";
import {
  HISTORY_SCAN,
  activePrs,
  agentsSeen,
  hotSpots,
  parseView,
  parseWindowDays,
  prKey,
  repoList,
  scopeTo,
  splitBy,
  terminalNotes,
  viewCounts,
  viewOfPr,
} from "../dashboard.js";
import type { AnalysisRow, PrStates, SessionRow } from "../dashboard.js";
import {
  agentMix,
  categoryCounts,
  cleanPrs,
  historyRows,
  trendUnitDays,
  runChain,
  sessionLogRows,
  spendSummary,
  trendBuckets,
} from "../history.js";
import type { AgentStat, CategoryCount, TrendBucket, Verdict } from "../history.js";
import type { UiAgent, UiSeverity } from "../serialize.js";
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

/** Pull request numbers are stored as Postgres `int4`; a larger one would fail there as a 500. */
const MAX_PR_NUMBER = 2_147_483_647;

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

/**
 * The triage list answers one tab at a time: `work` is the default and hides
 * pull requests ISY was silent about, `clean` is the quiet half on its own. The
 * split happens here rather than in the browser because the counts beside the
 * tabs have to agree with the list under them. The history screen has no such
 * tab — its `verdict` and `severity` filters say the same thing with more
 * precision (`history.ts`).
 */
const VIEW_QUERY = {
  view: { type: "string", enum: ["work", "clean"] },
  repo: { type: "string" },
} as const;

const HOT_SPOT_WINDOW_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How far the trend strip looks back by default, and how far it may be asked to. */
const TREND_WEEKS = 12;
const MAX_TREND_WEEKS = 52;
const HISTORY_PAGE = 20;
const MAX_HISTORY_PAGE = 100;
/** A webhook this old means GitHub stopped talking to us, not that it is quiet. */
const WEBHOOK_DOWN_MS = 7 * 24 * 60 * 60 * 1000;
const WEBHOOK_DEGRADED_MS = 24 * 60 * 60 * 1000;

/**
 * The columns only history reads: what a run cost, how long it took, and which
 * stage it stopped at. Kept apart from `ANALYSIS_FIELDS` so the triage queries,
 * which run on every poll, keep selecting the narrow row.
 */
const HISTORY_FIELDS = {
  ...ANALYSIS_FIELDS,
  prHeadSha: true,
  stage: true,
  costUsd: true,
  durationMs: true,
  tokensIn: true,
  tokensOut: true,
} as const;

/**
 * `Analysis.costUsd` is a Prisma `Decimal`. Nothing downstream does decimal
 * arithmetic on it — it is summed and printed — so it becomes a number at the
 * edge rather than leaking a Decimal into the aggregates and onto the wire.
 */
function withNumericCost(row: Omit<AnalysisRow, "costUsd"> & { costUsd: unknown }): AnalysisRow {
  return { ...row, costUsd: row.costUsd == null ? null : Number(row.costUsd) };
}

async function historyAnalyses(repos: readonly string[], since?: Date): Promise<AnalysisRow[]> {
  if (repos.length === 0) return [];
  const rows = await prisma.analysis.findMany({
    where: { repoFullName: { in: [...repos] }, ...(since ? { createdAt: { gte: since } } : {}) },
    orderBy: { createdAt: "desc" },
    take: HISTORY_SCAN,
    select: HISTORY_FIELDS,
  });
  return rows.map(withNumericCost);
}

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

/** Pull requests with work in flight, as `repo#number` keys. */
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
 * did not upload for, or does not work on by GitHub's account, is not theirs to
 * look at.
 */
export async function registerDashboardRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { view?: string; repo?: string } }>(
    "/api/v1/prs",
    {
      onRequest: authenticate,
      schema: { querystring: { type: "object", properties: VIEW_QUERY } },
    },
    async (request) => {
      const view = parseView(request.query.view);
      // Narrowed by the plan before the query string narrows it further: a
      // `?repo=` naming a locked repository has to read as "not yours", which
      // is what `scopeTo` already does with a name outside the list.
      const [all, tier] = await Promise.all([
        userRepos(request.auth!.userId),
        userTier(request.auth!.userId),
      ]);
      const repos = scopeTo(visibleRepos(tier, all), request.query.repo);
      const rows = await recentAnalyses(repos);
      const [sessions, queued, states] = await Promise.all([
        sessionsFor(rows),
        queuedPrs(),
        prStates(repos),
      ]);
      const split = splitBy(activePrs(rows, sessions, queued, states), viewOfPr);
      return { prs: split[view], counts: viewCounts(split) };
    },
  );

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
            pr: { type: "integer", minimum: 1, maximum: MAX_PR_NUMBER },
          },
        },
      },
    },
    async (request, reply) => {
      const { repo, branch, pr } = request.query;
      const repos = await userRepos(request.auth!.userId);
      if (!repos.includes(repo)) return reply.code(404).send({ error: `no analysis for ${repo}` });

      // An explicit pull request wins over the branch: `--pr` is how the caller
      // says the checkout has moved on and the branch no longer identifies it.
      const row = await prisma.analysis.findFirst({
        where: {
          repoFullName: repo,
          outcome: { notIn: ["error", "over_limit"] },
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
   * two come to together. Only the web has room to show this, and it is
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
      if (!repos.includes(repo)) return reply.code(404).send({ error: `no analysis for ${repo}` });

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
          // its own branch, but the branch to show a person is the trunk.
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

  /**
   * Every repository the account has uploaded a session for, including the ones
   * this plan may not open — those come back `locked`. Listing them is the
   * point: a repository silently missing from the switcher reads as lost data,
   * a locked one reads as a plan.
   */
  app.get("/api/v1/repos", { onRequest: authenticate }, async (request) => {
    const [repos, tier] = await Promise.all([
      userRepos(request.auth!.userId),
      userTier(request.auth!.userId),
    ]);
    const rows = await recentAnalyses(repos);
    const [sessions, queued, states] = await Promise.all([
      sessionsFor(rows),
      queuedPrs(),
      prStates(repos),
    ]);
    // The counter beside a repository counts what the default tab shows: a
    // number that includes hidden pull requests contradicts the list under it.
    const split = splitBy(activePrs(rows, sessions, queued, states), viewOfPr);
    return { repos: repoList(repos, split.work, visibleRepos(tier, repos)) };
  });

  /**
   * The history screen's log. Two shapes behind one route: `mode=prs` is a row
   * per pull request, `mode=sessions` a row per upload — the second is the only
   * place a session with no pull request is visible at all.
   *
   * Filtering happens here rather than in the browser so that `total` is the
   * honest size of the filtered set: the page is a window onto it, and a count
   * taken before the filter turns "347 runs" into a lie three rows long.
   */
  /**
   * The history screen is a paid feature: `requirePaid` answers 402 on `free`,
   * and it guards all three of its routes rather than the page, because a page
   * is a drawing and `/api/v1/history?weeks=52` is one query string away.
   */
  app.get<{
    Querystring: {
      mode?: "prs" | "sessions";
      limit?: number;
      offset?: number;
      repo?: string;
      agent?: UiAgent;
      category?: string;
      severity?: UiSeverity;
      verdict?: Verdict;
      state?: PrState;
      file?: string;
      weeks?: number;
    };
  }>(
    "/api/v1/history",
    {
      onRequest: [authenticate, requirePaid],
      schema: {
        querystring: {
          type: "object",
          properties: {
            mode: { type: "string", enum: ["prs", "sessions"] },
            limit: { type: "integer", minimum: 1, maximum: MAX_HISTORY_PAGE },
            offset: { type: "integer", minimum: 0 },
            repo: { type: "string" },
            agent: { type: "string" },
            category: { type: "string" },
            severity: { type: "string", enum: ["critical", "friction", "assumption"] },
            verdict: { type: "string" },
            state: { type: "string", enum: ["open", "closed", "merged"] },
            file: { type: "string" },
            weeks: { type: "integer", minimum: 1, maximum: MAX_TREND_WEEKS },
          },
        },
      },
    },
    async (request) => {
      const { mode = "prs", repo, agent, category, severity, verdict, state, file } =
        request.query;
      const userId = request.auth!.userId;
      const repos = await userRepos(userId);
      // Sessions are the account's own and need no repository in scope: one
      // whose pull request is not analysed yet is what that log is for.
      if (repos.length === 0 && mode === "prs") return { mode, rows: [], total: 0 };

      const limit = request.query.limit ?? HISTORY_PAGE;
      const offset = request.query.offset ?? 0;
      // One window for the whole screen: the same `weeks` the summary takes, so
      // the log and the panels beside it are never counted over different spans.
      const weeks = request.query.weeks ?? TREND_WEEKS;
      const since = new Date(Date.now() - weeks * 7 * DAY_MS);

      const analyses = await historyAnalyses(repos, since);

      if (mode === "sessions") {
        const sessions = await prisma.session.findMany({
          where: { userId, ...(since ? { startedAt: { gte: since } } : {}) },
          orderBy: { startedAt: "desc" },
          take: HISTORY_SCAN,
          select: {
            id: true,
            agent: true,
            startedAt: true,
            endedAt: true,
            repoFullName: true,
            branch: true,
            hasFileEdits: true,
          },
        });
        const rows = sessionLogRows(sessions, analyses, { repo, agent });
        return { mode, rows: rows.slice(offset, offset + limit), total: rows.length };
      }

      const [sessions, states] = await Promise.all([sessionsFor(analyses), prStates(repos)]);
      const rows = historyRows(analyses, sessions, states, {
        repo,
        agent,
        category,
        severity,
        verdict,
        state,
        file,
      });
      return { mode, rows: rows.slice(offset, offset + limit), total: rows.length };
    },
  );

  /**
   * Every run on one pull request, oldest first, with the signal delta between
   * neighbours. This is what a log row expands into — the half of `Analysis`
   * the triage screen collapses away.
   */
  app.get<{ Querystring: { repo: string; pr: number } }>(
    "/api/v1/history/runs",
    {
      onRequest: [authenticate, requirePaid],
      schema: {
        querystring: {
          type: "object",
          required: ["repo", "pr"],
          properties: { repo: { type: "string" }, pr: { type: "integer", minimum: 1, maximum: MAX_PR_NUMBER } },
        },
      },
    },
    async (request, reply) => {
      const { repo, pr } = request.query;
      const repos = await userRepos(request.auth!.userId);
      if (!repos.includes(repo)) return reply.code(404).send({ error: `no analysis for ${repo}` });

      const rows = await prisma.analysis.findMany({
        where: { repoFullName: repo, prNumber: pr },
        orderBy: { createdAt: "asc" },
        take: MAX_HISTORY_PAGE,
        select: HISTORY_FIELDS,
      });
      return { repo, prNumber: pr, runs: runChain(rows.map(withNumericCost)) };
    },
  );

  /**
   * The three aggregates the history screen carries beside its log: the weekly
   * trend, what the window cost, and how much of what ISY said was acted on.
   * One route because the page needs all three at once and none of them is
   * worth a round trip of its own.
   */
  app.get<{ Querystring: { weeks?: number; repo?: string } }>(
    "/api/v1/history/summary",
    {
      onRequest: [authenticate, requirePaid],
      schema: {
        querystring: {
          type: "object",
          properties: {
            weeks: { type: "integer", minimum: 1, maximum: MAX_TREND_WEEKS },
            repo: { type: "string" },
          },
        },
      },
    },
    async (request) => {
      const weeks = request.query.weeks ?? TREND_WEEKS;
      const repo = request.query.repo;
      const empty = {
        weeks,
        trendUnitDays: trendUnitDays(weeks),
        trend: [] as TrendBucket[],
        categories: [] as CategoryCount[],
        agents: [] as AgentStat[],
        spend: spendSummary([]),
        cleanPrs: cleanPrs([]),
      };

      const repos = await userRepos(request.auth!.userId);
      const scope = repo ? repos.filter((name) => name === repo) : repos;
      if (scope.length === 0) return empty;

      const now = Date.now();
      const rows = await historyAnalyses(scope, new Date(now - weeks * 7 * DAY_MS));
      // The agent of a run lives on its sessions, so this aggregate is the one
      // that needs them; the other three read the analysis rows alone.
      const sessions = await sessionsFor(rows);
      return {
        weeks,
        // The bar's width in days: a month is read day by day, longer windows
        // by week, and the strip has to label what one bar means.
        trendUnitDays: trendUnitDays(weeks),
        trend: trendBuckets(rows, { weeks, now }),
        categories: categoryCounts(rows),
        agents: agentMix(rows, sessions),
        spend: spendSummary(rows),
        cleanPrs: cleanPrs(rows),
      };
    },
  );

  /**
   * The period switcher is a drawing until the server agrees with it: a locked
   * option is one query string away, so the plan is applied here, where the
   * rows are read, and `windowDaysFor` is the only place that knows the rule.
   */
  app.get<{ Querystring: { window?: string } }>(
    "/api/v1/hotspots",
    { onRequest: authenticate },
    async (request) => {
      const [all, tier] = await Promise.all([
        userRepos(request.auth!.userId),
        userTier(request.auth!.userId),
      ]);
      const repos = visibleRepos(tier, all);
      if (repos.length === 0) return { items: [], sessions: 0 };

      const days = windowDaysFor(tier, parseWindowDays(request.query.window));
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      const rows = await prisma.analysis.findMany({
        where: { repoFullName: { in: repos }, createdAt: { gte: since } },
        orderBy: { createdAt: "desc" },
        take: HISTORY_SCAN,
        select: ANALYSIS_FIELDS,
      });
      return hotSpots(rows);
    },
  );

  /**
   * The dashboard chrome. `tier` rides along rather than being fetched from
   * `/api/v1/account`, which the screen has no other use for: this endpoint is
   * already on every product page and `AutoRefresh` re-runs the page every 30
   * seconds, so the lifetime counters would be recomputed for one string.
   */
  app.get("/api/v1/system", { onRequest: authenticate }, async (request) => {
    const userId = request.auth!.userId;
    const [repos, sessions, tier] = await Promise.all([
      userRepos(userId),
      prisma.session.findMany({
        where: { userId },
        distinct: ["agent"],
        select: { agent: true },
      }),
      userTier(userId),
    ]);

    // Whether this account has ever been analysed, which is what decides
    // between the onboarding and an empty tab. It rides here rather than being
    // a count off `/api/v1/history`: that screen is a paid one now, and the
    // dashboard must not need it to render.
    const analysed =
      repos.length === 0
        ? null
        : await prisma.analysis.findFirst({
            where: { repoFullName: { in: repos } },
            select: { id: true },
          });

    return {
      // Who is reading, for the product analytics the dashboard shell starts.
      // The account id and not the GitHub login: a login can be renamed, and
      // the history behind it would come apart at the rename. It rides here for
      // the same reason `tier` does — every product screen already asks this
      // endpoint, and `/api/v1/me` would be a second round trip per render.
      userId,
      webhook: webhookStatus(webhookHealth.lastAt),
      lastSyncAt: webhookHealth.lastAt?.toISOString() ?? null,
      connectedRepos: repos.length,
      agentsSeen: agentsSeen(sessions),
      tier,
      analysedEver: analysed !== null,
    };
  });
}
