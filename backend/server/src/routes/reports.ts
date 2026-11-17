import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { parseLines } from "isy/parser";
import { prisma } from "../db.js";
import type { Analysis, Session } from "../generated/prisma/client.js";
import { judged, verdictOf } from "../history.js";
import { cacheView, cachedView, etagOf, reportKey } from "../report-cache.js";
import { maskSignals } from "../mask.js";
import { buildReportView } from "../report-view.js";
import type { ReportViewData } from "../report-view.js";
import { webBaseUrl } from "./auth.js";
import type { Signal } from "../stage2.js";
import { readTranscript } from "../storage.js";

export interface LoadedReport {
  view: ReportViewData;
  /** What the view was built from: the cache key and the ETag are both this. */
  key: string;
}

/**
 * Access is by unguessable link, with no repository permission check.
 *
 * ponytail: a known and accepted risk — a leaked link is a leaked report. Replace
 * with a GitHub permission check before the first external pilot.
 */
export async function loadReportView(analysisId: string): Promise<LoadedReport | undefined> {
  const analysis = await prisma.analysis.findUnique({ where: { id: analysisId } });
  if (!analysis) return undefined;

  const rows = await prisma.session.findMany({
    where: { id: { in: analysis.sessionIds } },
    select: {
      id: true,
      claudeSessionId: true,
      agent: true,
      startedAt: true,
      endedAt: true,
      rawPath: true,
      updatedAt: true,
    },
  });

  // The two cheap queries above run either way: they are what says whether the
  // expensive half is still valid.
  const key = reportKey(analysis.id, rows);
  const cached = cachedView(key);
  if (cached) return { view: cached, key };

  // Seconds of masking on big sessions (`storage.ts:readTranscript`), and the
  // page, its drawer and the warm-up after a run (`queue.ts:runJob`) can all ask
  // at once: they share the one build.
  let pending = building.get(key);
  if (!pending) {
    pending = buildView(analysis, rows, key).finally(() => building.delete(key));
    building.set(key, pending);
  }
  return { view: await pending, key };
}

const building = new Map<string, Promise<ReportViewData>>();

async function buildView(
  analysis: Analysis,
  rows: readonly Pick<Session, "id" | "claudeSessionId" | "agent" | "startedAt" | "endedAt" | "rawPath">[],
  key: string,
): Promise<ReportViewData> {
  const sessions = [];
  for (const row of rows) {
    let parsed;
    try {
      parsed = parseLines((await readTranscript(row.rawPath)).split("\n"));
    } catch {
      // A transcript that is gone — pruned, or a volume that lost it — costs the
      // session its feed, not its existence. The section still says the session
      // happened, and the signals still render.
    }
    sessions.push({
      id: row.id,
      claudeSessionId: row.claudeSessionId,
      agent: row.agent,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      parsed,
    });
  }

  const signals = maskSignals((analysis.signals ?? []) as unknown as Signal[]);
  const view = buildReportView({
    analysisId: analysis.id,
    repoFullName: analysis.repoFullName,
    prNumber: analysis.prNumber,
    prTitle: analysis.prTitle,
    signals,
    tokens: (analysis.tokensIn ?? 0) + (analysis.tokensOut ?? 0),
    // Findings stand even on a row that failed after them, writing its comment
    // (`queue.ts:settle`): they were read off the sessions.
    noVerdict: judged(analysis) || signals.length > 0 ? undefined : verdictOf(analysis),
    sessions,
  });

  cacheView(key, view);
  return view;
}

/**
 * The report never changes once the analysis has run, so a reader who comes
 * back gets a 304 instead of the payload. `no-cache` is "store it and ask",
 * not "do not store it".
 */
function fresh(
  request: FastifyRequest,
  reply: FastifyReply,
  prefix: string,
  key: string,
): boolean {
  const etag = etagOf(prefix, key);
  reply.header("cache-control", "private, no-cache");
  reply.header("etag", etag);
  return request.headers["if-none-match"] === etag;
}

export async function registerReportRoutes(app: FastifyInstance): Promise<void> {
  /**
   * The page, without the transcript: it is nine tenths of the payload and
   * belongs to a drawer most readers never open, so it is fetched when it is
   * opened (`/api/v1/reports/:id/transcript`) rather than shipped with the feed.
   */
  app.get<{ Params: { id: string } }>("/api/v1/reports/:id", async (request, reply) => {
    const report = await loadReportView(request.params.id);
    if (!report) return reply.code(404).send({ error: "no such report" });
    if (fresh(request, reply, "report", report.key)) return reply.code(304).send();
    const { transcript: _transcript, ...rest } = report.view;
    return rest;
  });

  app.get<{ Params: { id: string } }>(
    "/api/v1/reports/:id/transcript",
    async (request, reply) => {
      const report = await loadReportView(request.params.id);
      if (!report) return reply.code(404).send({ error: "no such report" });
      // A different body under the same key, so a different tag.
      if (fresh(request, reply, "transcript", report.key)) return reply.code(304).send();
      return { transcript: report.view.transcript };
    },
  );

  /**
   * The link every published comment carries (`report.ts:reportLink`). The page
   * itself is the front-end's; this only keeps the published URL working.
   */
  app.get<{ Params: { id: string } }>("/r/:id", async (request, reply) =>
    reply.redirect(`${webBaseUrl()}/pr/${encodeURIComponent(request.params.id)}`, 302),
  );
}
