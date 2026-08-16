import { gunzipSync } from "node:zlib";
import "dotenv/config";
import Fastify from "fastify";
import { registerAuthRoutes } from "./routes/auth.js";
import { MAX_BODY_BYTES, registerSessionRoutes } from "./routes/sessions.js";

const app = Fastify({ logger: true });

function httpError(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode });
}

// Fastify does not decompress request bodies. The hook sends gzip (§4.5).
app.addContentTypeParser("application/json", { parseAs: "buffer" }, (request, body, done) => {
  let raw = body as Buffer;

  if (/\bgzip\b/i.test(request.headers["content-encoding"] ?? "")) {
    try {
      raw = gunzipSync(raw, { maxOutputLength: MAX_BODY_BYTES * 2 });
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

app.get("/healthz", async () => ({ ok: true }));

await registerAuthRoutes(app);
await registerSessionRoutes(app);

const port = Number(process.env.PORT ?? 3000);
app.listen({ port, host: "0.0.0.0" }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
