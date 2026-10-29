import { gunzipSync } from "node:zlib";
import "dotenv/config";
import Fastify from "fastify";
import type { FastifyError } from "fastify";
import { startWorker } from "./queue.js";
import { registerAccountRoutes } from "./routes/account.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerBillingRoutes } from "./routes/billing.js";
import { registerCodeRoutes } from "./routes/codes.js";
import { registerDashboardRoutes } from "./routes/dashboard.js";
import { registerKeyRoutes } from "./routes/keys.js";
import { registerPairingRoutes } from "./routes/pairing.js";
import { registerReportRoutes } from "./routes/reports.js";
import { MAX_BODY_BYTES, registerSessionRoutes } from "./routes/sessions.js";
import { registerWebhookRoutes } from "./routes/webhooks.js";

const app = Fastify({ logger: true });

function httpError(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode });
}

// Fastify does not decompress request bodies. The hook sends gzip.
app.addContentTypeParser("application/json", { parseAs: "buffer" }, (request, body, done) => {
  let raw = body as Buffer;
  // Kept before decompression: the webhook signature covers the bytes as sent.
  request.rawBody = raw;

  if (/\bgzip\b/i.test(request.headers["content-encoding"] ?? "")) {
    try {
      // Each route's own limit, not the upload's: this runs before any handler,
      // so a webhook would otherwise inflate 100 MB for a sender whose signature
      // nobody has checked yet.
      const limit = request.routeOptions.bodyLimit ?? MAX_BODY_BYTES;
      raw = gunzipSync(raw, { maxOutputLength: limit * 2 });
    } catch (cause) {
      const tooLarge = (cause as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE";
      done(
        tooLarge
          ? httpError(413, "decompressed body exceeds the size limit")
          : httpError(400, "body is not valid gzip"),
        undefined,
      );
      return;
    }
  }

  if (raw.length === 0) {
    done(null, undefined);
    return;
  }

  try {
    done(null, JSON.parse(raw.toString("utf8")));
  } catch {
    done(httpError(400, "body is not valid JSON"), undefined);
  }
});

// Fastify's default handler puts a thrown error's message in the response, and
// for a 500 that is a database or library message about our internals. The
// shape stays the default one; only the message is withheld, and logged.
app.setErrorHandler<FastifyError>((error, request, reply) => {
  const status = error.statusCode ?? 500;
  if (status < 500) return reply.send(error);
  request.log.error({ err: error }, "request failed");
  return reply
    .code(status)
    .send({ statusCode: status, error: "Internal Server Error", message: "Internal Server Error" });
});

app.get("/healthz", async () => ({ ok: true }));

await registerAuthRoutes(app);
await registerSessionRoutes(app);
await registerKeyRoutes(app);
await registerPairingRoutes(app);
await registerWebhookRoutes(app);
await registerReportRoutes(app);
await registerDashboardRoutes(app);
await registerAccountRoutes(app);
await registerCodeRoutes(app);
await registerBillingRoutes(app);

const port = Number(process.env.PORT ?? 3000);
app
  .listen({ port, host: "0.0.0.0" })
  .then(() => startWorker(app.log))
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
