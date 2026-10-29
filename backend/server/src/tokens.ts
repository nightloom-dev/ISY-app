import { createHash, randomBytes } from "node:crypto";

const TOKEN_PREFIX = "isy_";

export function generateToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

/**
 * An id nobody can guess, for rows whose only access control is the link that
 * carries them (`Analysis`). `cuid()` will not do: it embeds a timestamp and a
 * counter, so one report id is a neighbour away from another repository's
 * transcript.
 */
export function randomId(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * `isy_abcd…wxyz` — enough of a token to recognise it in a list of keys, and
 * not enough to use. Stored at creation because nothing else survives: the
 * middle exists only inside `hashToken`, which is one way.
 */
export function tokenPreview(token: string): string {
  return `${token.slice(0, TOKEN_PREFIX.length + 4)}…${token.slice(-4)}`;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Extracts the token from an `Authorization: Bearer <token>` header. */
export function bearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer[ \t]+(\S+)$/i.exec(header.trim());
  return match?.[1];
}

export type RateLimiter = (key: string, now?: number) => boolean;

/**
 * Sliding-window counter. Returns false once `limit` hits fall inside `windowMs`.
 *
 * ponytail: in-memory and never evicts idle keys, so it resets on restart and
 * does not span instances. Move to a Postgres counter if either starts to matter.
 */
export function createRateLimiter(limit: number, windowMs: number): RateLimiter {
  const hits = new Map<string, number[]>();

  return (key, now = Date.now()) => {
    const recent = (hits.get(key) ?? []).filter((at) => at > now - windowMs);
    hits.set(key, recent);
    if (recent.length >= limit) return false;
    recent.push(now);
    return true;
  };
}

export interface ExpiringMap<T> {
  issue(key: string, value: T, now?: number): void;
  /** The stored value, or `undefined` when the key is unknown or has expired. */
  consume(key: string, now?: number): T | undefined;
}

/**
 * One-shot keys that expire, each carrying a value. Used for OAuth `state`,
 * which has to remember where the sign-in was headed: the callback cannot take
 * that from its own query string without handing anyone an open redirect.
 *
 * Bounded, because issuing one costs nothing and needs no account: a loop on
 * the sign-in URL would otherwise grow it for as long as the TTL lasts. Past
 * `max` the oldest key goes, which costs that sign-in a retry.
 *
 * ponytail: single-process only. With more than one instance, sign the state
 * and its payload with a server secret instead of remembering them.
 */
export function createExpiringMap<T>(ttlMs: number, max = 10_000): ExpiringMap<T> {
  const issued = new Map<string, { value: T; expiresAt: number }>();

  const prune = (now: number) => {
    for (const [key, entry] of issued) {
      if (entry.expiresAt <= now) issued.delete(key);
    }
  };

  return {
    issue(key, value, now = Date.now()) {
      prune(now);
      // Insertion order: the first key is the oldest.
      if (issued.size >= max) issued.delete(issued.keys().next().value!);
      issued.set(key, { value, expiresAt: now + ttlMs });
    },
    consume(key, now = Date.now()) {
      prune(now);
      const entry = issued.get(key);
      if (!entry) return undefined;
      issued.delete(key);
      return entry.value;
    },
  };
}
