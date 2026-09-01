import type { FastifyInstance } from "fastify";
import { parseLines } from "isy/parser";
import { prisma } from "../db.js";
import { buildReportView } from "../report-view.js";
import type { ReportViewData } from "../report-view.js";
import { webBaseUrl } from "./auth.js";
import type { Signal } from "../stage2.js";
import { readTranscript } from "../storage.js";

/**
 * Access is by unguessable link, with no repository permission check (§9).
 *
 * ponytail: the accepted §11.3 risk — a leaked link is a leaked report. Replace
 * with a GitHub permission check before the first external pilot.
 */
export async function loadReportView(analysisId: string): Promise<ReportViewData | undefined> {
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
    },
  });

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

  return buildReportView({
    analysisId: analysis.id,
    repoFullName: analysis.repoFullName,
    prNumber: analysis.prNumber,
    prTitle: analysis.prTitle,
    signals: (analysis.signals ?? []) as unknown as Signal[],
    tokens: (analysis.tokensIn ?? 0) + (analysis.tokensOut ?? 0),
    sessions,
  });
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
    const { transcript: _transcript, ...rest } = report;
    return rest;
  });

  app.get<{ Params: { id: string } }>(
    "/api/v1/reports/:id/transcript",
    async (request, reply) => {
      const report = await loadReportView(request.params.id);
      if (!report) return reply.code(404).send({ error: "no such report" });
      return { transcript: report.transcript };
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
