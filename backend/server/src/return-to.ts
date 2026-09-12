/**
 * Where the browser goes once GitHub is done with it.
 *
 * The value starts life in the dashboard's query string, so by the time it
 * reaches here it is attacker-supplied: anything that survives this function is
 * pasted onto `PUBLIC_WEB_URL` and handed to the browser as a `Location`. A
 * string a browser reads as carrying its own host — `//evil.com`, `/\evil.com`,
 * `https://evil.com` — would turn the sign-in into a phishing hop, so the rule
 * is a path and nothing else.
 *
 * Rejection is silent on purpose: there is no legitimate way to arrive here
 * with a rejected value, and naming the shape that failed only helps the sender
 * find one that does not.
 */

/** Where a sign-in with nothing better to do ends up. */
export const DEFAULT_RETURN_TO = "/dashboard";

/** Long enough for a report id and a filter, short enough not to be a payload. */
const MAX_LENGTH = 512;

/**
 * Printable ASCII, and nothing else.
 *
 * Below `!` is whitespace and the control characters a header parser could read
 * as a second line. Above `~` is worse than useless: Node refuses a non-latin1
 * character in a header at all (`ERR_INVALID_CHAR`), and on the success path
 * that throw would land *after* the token was issued and the cookie set — a
 * sign-in that worked, answered with a 500. Every `returnTo` this app builds is
 * percent-encoded and therefore already inside this range.
 */
const PRINTABLE_ASCII = /^[!-~]+$/;

/**
 * `unknown`, not `string`: a query string is whatever the sender typed, and
 * Fastify answers `?returnTo=a&returnTo=b` with an array. Typing this parameter
 * as a string would only move the surprise to the first `.startsWith` call.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_RETURN_TO;
  if (!value || value.length > MAX_LENGTH) return DEFAULT_RETURN_TO;
  // A path, not a URL: one leading slash, and no authority behind it.
  if (!value.startsWith("/") || value.startsWith("//")) return DEFAULT_RETURN_TO;
  if (!PRINTABLE_ASCII.test(value)) return DEFAULT_RETURN_TO;
  // Browsers normalise the backslash to `/`, which is what makes `/\evil.com`
  // protocol-relative by the time it is resolved.
  if (value.includes("\\")) return DEFAULT_RETURN_TO;
  return value;
}
