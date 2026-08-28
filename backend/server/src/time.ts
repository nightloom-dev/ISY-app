/**
 * Time in the words a reader uses. Transcripts carry ISO 8601 — 24 characters
 * per record, and both readers of that record, the reviewer and the model, have
 * to do arithmetic before they can tell whether two calls were a second or an
 * hour apart. Everything here is UTC and says so: the transcript never carries
 * the developer's zone, and a bare local-looking time would be a guess.
 */

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function parsed(iso: string | undefined): Date | undefined {
  if (!iso) return undefined;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? undefined : at;
}

/** `10:00`, or nothing when the transcript carried no usable timestamp. */
export function clock(iso: string | undefined): string | undefined {
  return parsed(iso)?.toISOString().slice(11, 16);
}

/** `10:00:30`: the per-record form, where two calls share a minute. */
export function clockSeconds(iso: string | undefined): string | undefined {
  return parsed(iso)?.toISOString().slice(11, 19);
}

/** `18 Aug 2026`. Spelled out rather than numeric: `08/09` reads two ways. */
export function day(iso: string | undefined): string | undefined {
  const at = parsed(iso);
  if (!at) return undefined;
  return `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;
}

/** `18 Aug 2026 10:00 UTC` — the one form that stands alone in a sentence. */
export function stamp(iso: string | undefined): string | undefined {
  const at = day(iso);
  return at && `${at} ${clock(iso)} UTC`;
}

/** A duration read without counting zeros: `40s`, `4m`, `1h20`. */
export function span(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0s";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}`;
}

/** The same, between two timestamps. Nothing when either end is missing. */
export function between(from: string | undefined, to: string | undefined): string | undefined {
  const start = parsed(from);
  const end = parsed(to);
  if (!start || !end) return undefined;
  return span(end.getTime() - start.getTime());
}

/** Whole UTC days from one timestamp to another, for a session that ran past midnight. */
export function daysApart(from: string | undefined, to: string | undefined): number {
  const start = parsed(from);
  const end = parsed(to);
  if (!start || !end) return 0;
  const startDay = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const endDay = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  return Math.round((endDay - startDay) / 86_400_000);
}
