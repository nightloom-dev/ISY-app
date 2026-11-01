import { gunzipSync } from "node:zlib";
import type { FastifyRequest } from "fastify";

/**
 * What a body may hold beside one long run of plain text. An upload is one long
 * base64 string and a few small fields, under 20 KB at the schema's limits, and
 * no other route's limit lets in more than this whole.
 *
 * This runs before schema and handler, and the parse below blocks the event
 * loop: 100 MB of small arrays overruns the heap and takes the process with it,
 * and the same size in keys past 16 KB takes half a minute. A count of brackets
 * would pass the keys.
 *
 * ponytail: a check of the shape, not of what the parse may allocate. A limit on
 * that needs a parser off the main thread.
 */
const MAX_BESIDE_ONE_RUN = 2 * 1024 * 1024;

function httpError(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode });
}

/**
 * A run with no `"`, `,`, `:`, `[` or `{` can only be one string, one number or
 * blanks, and those parse in one pass at about a byte of heap a byte. Searched
 * for natively, because a real upload pays for this.
 */
function tooMuchBesideOneRun(body: Buffer): boolean {
  if (body.length <= MAX_BESIDE_ONE_RUN) return false;
  let longest = body.subarray(0, 0);
  for (let start = 0; start < body.length; ) {
    const quote = body.indexOf(0x22, start);
    const end = quote === -1 ? body.length : quote;
    if (end - start > longest.length) longest = body.subarray(start, end);
    // What came before is beside the longest run, whichever run that turns out to be.
    if (end + 1 - longest.length > MAX_BESIDE_ONE_RUN) return true;
    start = end + 1;
  }
  return [0x2c, 0x3a, 0x5b, 0x7b].some((byte) => longest.includes(byte));
}

/** Fastify does not decompress request bodies. The hook sends gzip. */
export function parseJsonBody(
  request: FastifyRequest,
  body: Buffer,
  done: (error: Error | null, parsed?: unknown) => void,
): void {
  let raw = body;
  // Kept before decompression: the webhook signature covers the bytes as sent.
  request.rawBody = raw;

  if (/\bgzip\b/i.test(request.headers["content-encoding"] ?? "")) {
    try {
      // Each route's own limit, not the upload's: this runs before any handler,
      // so a webhook would otherwise inflate 100 MB for a sender whose signature
      // nobody has checked yet.
      raw = gunzipSync(raw, { maxOutputLength: request.routeOptions.bodyLimit * 2 });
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

  if (tooMuchBesideOneRun(raw)) {
    done(httpError(413, "body holds too much beside one long string"), undefined);
    return;
  }

  try {
    done(null, JSON.parse(raw.toString("utf8")));
  } catch {
    done(httpError(400, "body is not valid JSON"), undefined);
  }
}
