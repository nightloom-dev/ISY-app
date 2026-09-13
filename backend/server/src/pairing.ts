import { randomBytes } from "node:crypto";

/**
 * Handing a key to a terminal that is already waiting for one.
 *
 * `isy init` used to end in a copy and a paste: the CLI flow of `/auth/github`
 * printed the token on a page, and the reader carried it back to the terminal
 * by hand — or, worse, ran a second command with it. The terminal is right
 * there and can hold the line, so the browser passes the key back through the
 * server instead: the CLI opens a pairing, sends the browser to the keys screen
 * with the short half of it, and polls until that screen answers.
 *
 * The shape is the OAuth device flow's, for its reason: two codes, because the
 * one the browser sees must not be the one that collects the token. `userCode`
 * travels in a URL and is read aloud by a human; `deviceCode` never leaves the
 * machine that opened the pairing.
 *
 * ponytail: in memory and single-process, the same ceiling `pendingStates` in
 * `routes/auth.ts` has. A pairing lives ten minutes and is worth nothing after
 * it is taken, so the day a second instance appears the fix is a table with a
 * TTL, not a redesign.
 */

/** Ten minutes: long enough to sign in through GitHub, short enough to forget. */
export const PAIRING_TTL_MS = 10 * 60 * 1000;

/**
 * How many pairings may be open at once. Not a rate limit — behind the proxy
 * every request arrives from one address, so a per-IP counter here would be a
 * way to lock every user out at once rather than a way to stop anyone. This is
 * only a ceiling on what an unauthenticated route may make us remember.
 */
export const MAX_LIVE_PAIRINGS = 1000;

/**
 * No `I`, `O`, `0` or `1`: the code is read off a screen and typed, or compared
 * against what the terminal printed, and those four are the pairs people get
 * wrong. 32 symbols over 8 places is 2^40 — far past guessing inside ten
 * minutes, and short enough to check at a glance.
 */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

/** `ABCD-EFGH`. The hyphen is for the eye; `parseUserCode` does not require it. */
export function generateUserCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let code = "";
  for (const byte of bytes) code += ALPHABET[byte % ALPHABET.length];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/**
 * What a browser sent us, as a code or as nothing.
 *
 * The value arrives in a query string a human may have retyped, so case and the
 * hyphen are forgiven. Everything else is not: an unknown character means this
 * is not one of our codes, and normalising it away would turn a typo into a
 * lookup for a different pairing.
 */
export function parseUserCode(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim().toUpperCase().replace(/-/g, "");
  if (raw.length !== CODE_LENGTH) return undefined;
  for (const char of raw) if (!ALPHABET.includes(char)) return undefined;
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

export interface Pairing {
  /** The secret the waiting CLI polls with. Never sent to the browser. */
  deviceCode: string;
  /** The half a human sees, in the URL and in the terminal. */
  userCode: string;
  expiresAt: number;
  /** Set once the browser hands a key over. */
  token?: string;
  /** Who handed it over, so the terminal can say whose account it now signs for. */
  githubLogin?: string;
}

export type PairingState =
  | { status: "pending" }
  | { status: "ready"; token: string; githubLogin: string }
  /** Never opened here, already taken, or the ten minutes ran out. */
  | { status: "unknown" };

export type ClaimResult = "claimed" | "taken" | "unknown";

export interface PairingStore {
  /** A new pairing, or `undefined` when too many are already open. */
  open(now?: number): Pairing | undefined;
  /** Whether a code is still waiting — checked before a key is minted for it. */
  pending(userCode: string, now?: number): boolean;
  claim(userCode: string, token: string, githubLogin: string, now?: number): ClaimResult;
  /**
   * What the waiting CLI gets. A ready pairing is handed over once and dropped:
   * the token is in the answer, and a second reader would be a second machine.
   */
  take(deviceCode: string, now?: number): PairingState;
  /** For tests and for the ceiling above. */
  size(now?: number): number;
}

export function createPairingStore(
  ttlMs: number = PAIRING_TTL_MS,
  maxLive: number = MAX_LIVE_PAIRINGS,
): PairingStore {
  const byDevice = new Map<string, Pairing>();
  const byUser = new Map<string, string>();

  const drop = (pairing: Pairing) => {
    byDevice.delete(pairing.deviceCode);
    byUser.delete(pairing.userCode);
  };

  const prune = (now: number) => {
    for (const pairing of byDevice.values()) {
      if (pairing.expiresAt <= now) drop(pairing);
    }
  };

  const find = (userCode: string, now: number): Pairing | undefined => {
    prune(now);
    const deviceCode = byUser.get(userCode);
    return deviceCode ? byDevice.get(deviceCode) : undefined;
  };

  return {
    open(now = Date.now()) {
      prune(now);
      if (byDevice.size >= maxLive) return undefined;

      // Regenerated rather than deduplicated by retry: at 2^40 a collision with
      // one of at most a thousand live codes is not a case worth branching on,
      // but overwriting one would point two terminals at one pairing.
      let userCode = generateUserCode();
      while (byUser.has(userCode)) userCode = generateUserCode();

      const pairing: Pairing = {
        deviceCode: randomBytes(24).toString("base64url"),
        userCode,
        expiresAt: now + ttlMs,
      };
      byDevice.set(pairing.deviceCode, pairing);
      byUser.set(pairing.userCode, pairing.deviceCode);
      return pairing;
    },

    pending(userCode, now = Date.now()) {
      const pairing = find(userCode, now);
      return pairing !== undefined && pairing.token === undefined;
    },

    claim(userCode, token, githubLogin, now = Date.now()) {
      const pairing = find(userCode, now);
      if (!pairing) return "unknown";
      // A second key for the same pairing would be a key nobody ever uses: the
      // terminal takes the first answer and stops asking.
      if (pairing.token !== undefined) return "taken";
      pairing.token = token;
      pairing.githubLogin = githubLogin;
      return "claimed";
    },

    take(deviceCode, now = Date.now()) {
      prune(now);
      const pairing = byDevice.get(deviceCode);
      if (!pairing) return { status: "unknown" };
      if (pairing.token === undefined) return { status: "pending" };
      drop(pairing);
      return {
        status: "ready",
        token: pairing.token,
        githubLogin: pairing.githubLogin ?? "",
      };
    },

    size(now = Date.now()) {
      prune(now);
      return byDevice.size;
    },
  };
}
