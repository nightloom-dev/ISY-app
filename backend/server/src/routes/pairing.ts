import type { FastifyInstance } from "fastify";
import { authenticateAny } from "../auth.js";
import { createPairingStore, PAIRING_TTL_MS, parseUserCode } from "../pairing.js";
import { issueCliKey } from "./keys.js";
import { KEYS_PATH, webBaseUrl } from "./auth.js";

/**
 * The three calls that let a running `isy init` be handed a key by the browser
 * (`pairing.ts` for what the codes are and why there are two).
 *
 * The CLI opens a pairing, sends the browser to the keys screen with the short
 * code, and polls. The screen mints a key the way its own form does and hands
 * it over. Nothing here replaces the paste: `isy init` waits on stdin at the
 * same time, so a browser on another machine — or one that cannot reach this
 * server — is still a working setup, one copy long.
 */

const store = createPairingStore();

/** How often the CLI should ask. Sent, not assumed, so the server can slow it down later. */
const POLL_INTERVAL_MS = 2000;

export async function registerPairingRoutes(app: FastifyInstance): Promise<void> {
  /**
   * Unauthenticated on purpose: this is the call a machine with no key makes
   * before it has one. It hands out nothing but two random strings, and a
   * pairing is worth something only to whoever already holds `deviceCode`.
   *
   * No per-IP limit: behind the proxy every request arrives from one address
   * (`Fastify` is not started with `trustProxy`), so such a limit would lock
   * every user out together. What is bounded is memory — `MAX_LIVE_PAIRINGS`.
   */
  app.post("/api/v1/cli/pairings", async (request, reply) => {
    let connectUrl: string;
    try {
      connectUrl = webBaseUrl() + KEYS_PATH;
    } catch {
      // No dashboard address configured: there is no page to send anyone to,
      // and the CLI falls back to the sign-in page that prints the token.
      return reply.code(503).send({ error: "no dashboard address is configured" });
    }

    const pairing = store.open();
    if (!pairing) {
      request.log.warn("pairing store is full");
      return reply.code(503).send({ error: "too many sign-ins are in flight, try again" });
    }

    return reply.code(201).header("cache-control", "no-store").send({
      deviceCode: pairing.deviceCode,
      userCode: pairing.userCode,
      connectUrl: `${connectUrl}?connect=${encodeURIComponent(pairing.userCode)}`,
      expiresInMs: PAIRING_TTL_MS,
      pollIntervalMs: POLL_INTERVAL_MS,
    });
  });

  /**
   * What the waiting CLI polls. Also unauthenticated — the `deviceCode` is the
   * credential, and it is 24 random bytes that never went near the browser.
   *
   * A ready pairing is answered once; the second ask gets `expired`, because by
   * then the key is on the machine that took it.
   */
  app.get<{ Params: { deviceCode: string } }>(
    "/api/v1/cli/pairings/:deviceCode",
    async (request, reply) => {
      const state = store.take(request.params.deviceCode);
      if (state.status === "unknown") {
        return reply.code(404).header("cache-control", "no-store").send({ status: "expired" });
      }
      return reply.header("cache-control", "no-store").send(state);
    },
  );

  /**
   * The browser's half: mint a key and give it to the terminal that is waiting
   * on this code.
   *
   * The pairing is checked before the key is made, not after — a key minted for
   * a code that expired would be the plan's one key, spent on nobody. The two
   * steps are not atomic, so two claims racing on one code can both pass the
   * check and one of them wastes a key; single process, one browser tab per
   * pairing, and the wasted key is listed and revocable, so this stays a
   * ponytail: rather than a lock.
   *
   * `authenticateAny`, like the rest of the keys screen: the account that has
   * just signed in for the first time is on the waitlist, and it is exactly the
   * account running `isy init`.
   */
  app.post<{ Params: { userCode: string }; Body: { name?: unknown } | undefined }>(
    "/api/v1/cli/pairings/:userCode/key",
    { onRequest: authenticateAny },
    async (request, reply) => {
      const auth = request.auth!;
      const code = parseUserCode(request.params.userCode);
      if (!code || !store.pending(code)) {
        return reply.code(404).send({ error: "that code is unknown or has expired" });
      }

      const issued = await issueCliKey(auth, request.body?.name);
      if (!issued.ok) {
        const answer = reply.code(issued.status);
        if (issued.retryAfter) answer.header("retry-after", issued.retryAfter);
        return answer.send({ error: issued.error });
      }

      const claim = store.claim(code, issued.token, auth.githubLogin);
      if (claim !== "claimed") {
        // The key exists either way — it is in the list and can be revoked — so
        // the answer still carries it. The reader copies it instead.
        request.log.warn({ userId: auth.userId, claim }, "pairing could not be claimed");
        return reply
          .code(201)
          .header("cache-control", "no-store")
          .send({
            token: issued.token,
            key: issued.key,
            delivered: false,
            error:
              claim === "taken"
                ? "that terminal already has a key"
                : "that code is unknown or has expired",
          });
      }

      request.log.info(
        { userId: auth.userId, keyId: issued.key.id },
        "created an api key for a waiting cli",
      );
      return reply
        .code(201)
        .header("cache-control", "no-store")
        .send({ token: issued.token, key: issued.key, delivered: true });
    },
  );
}
