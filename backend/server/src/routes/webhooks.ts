import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { Prisma } from "../generated/prisma/client.js";
import { enqueueAnalyzePr } from "../queue.js";
import { analyzePrJob, draftPr, prStateEvent, verifySignature } from "../webhooks.js";

/** PR events are a few kilobytes; the default 1 MB limit would already do. */
const WEBHOOK_BODY_BYTES = 1024 * 1024;

/**
 * Whether GitHub is still talking to us, for the dashboard's system panel.
 *
 * `rejectedAt` is a timestamp rather than a count because the endpoint is
 * public: anyone can post garbage at it, and a count would leave every user's
 * dot on "degraded" until the next deploy. Only a rejection newer than the last
 * accepted delivery says anything about a misconfiguration (`dashboard.ts`).
 *
 * ponytail: in-process, so it resets on deploy and one instance cannot see
 * another's traffic. A metrics table is the upgrade; until the panel is trusted
 * for anything but a green dot, a table would be the heavier half of the feature.
 */
export const webhookHealth = {
  lastAt: undefined as Date | undefined,
  rejectedAt: undefined as Date | undefined,
};

export async function registerWebhookRoutes(app: FastifyInstance): Promise<void> {
  app.post("/webhooks/github", { bodyLimit: WEBHOOK_BODY_BYTES }, async (request, reply) => {
    const secret = process.env.GITHUB_WEBHOOK_SECRET;
    if (!secret) throw new Error("GITHUB_WEBHOOK_SECRET is not set");

    const signature = request.headers["x-hub-signature-256"];
    if (
      !request.rawBody ||
      !verifySignature(secret, request.rawBody, typeof signature === "string" ? signature : undefined)
    ) {
      webhookHealth.rejectedAt = new Date();
      return reply.code(401).send({ error: "signature does not match" });
    }

    webhookHealth.lastAt = new Date();

    if (request.headers["x-github-event"] !== "pull_request") {
      return reply.code(202).send({ queued: false });
    }

    // Before the analysis branch, not instead of it: `reopened` is both a state
    // change and a reason to re-analyse.
    const state = prStateEvent(request.body);
    if (state) {
      await prisma.prState.upsert({
        where: { repoFullName_prNumber: { repoFullName: state.repoFullName, prNumber: state.prNumber } },
        create: state,
        update: { state: state.state },
      });
    }

    const draft = draftPr(request.body);
    if (draft) {
      await prisma.prState.updateMany({ where: draft, data: { analyzePayload: Prisma.DbNull } });
    }

    const payload = analyzePrJob(request.body);
    if (!payload) return reply.code(202).send({ queued: false, state: state?.state });

    // Answer before the analysis runs — GitHub times webhooks out after 10 seconds.
    const jobId = await enqueueAnalyzePr(payload);
    request.log.info(
      { jobId, repo: payload.repoFullName, prNumber: payload.prNumber },
      "queued analyze_pr",
    );
    return reply.code(202).send({ queued: true, jobId });
  });
}
