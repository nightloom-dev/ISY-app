import type { FastifyInstance } from "fastify";
import { enqueueAnalyzePr } from "../queue.js";
import { analyzePrJob, verifySignature } from "../webhooks.js";

/** PR events are a few kilobytes; the default 1 MB limit would already do. */
const WEBHOOK_BODY_BYTES = 1024 * 1024;

export async function registerWebhookRoutes(app: FastifyInstance): Promise<void> {
  app.post("/webhooks/github", { bodyLimit: WEBHOOK_BODY_BYTES }, async (request, reply) => {
    const secret = process.env.GITHUB_WEBHOOK_SECRET;
    if (!secret) throw new Error("GITHUB_WEBHOOK_SECRET is not set");

    const signature = request.headers["x-hub-signature-256"];
    if (
      !request.rawBody ||
      !verifySignature(secret, request.rawBody, typeof signature === "string" ? signature : undefined)
    ) {
      return reply.code(401).send({ error: "signature does not match" });
    }

    if (request.headers["x-github-event"] !== "pull_request") {
      return reply.code(202).send({ queued: false });
    }

    const payload = analyzePrJob(request.body);
    if (!payload) return reply.code(202).send({ queued: false });

    // Answer before the analysis runs — GitHub times webhooks out after 10 seconds (§6.2).
    const jobId = await enqueueAnalyzePr(payload);
    request.log.info(
      { jobId, repo: payload.repoFullName, prNumber: payload.prNumber },
      "queued analyze_pr",
    );
    return reply.code(202).send({ queued: true, jobId });
  });
}
