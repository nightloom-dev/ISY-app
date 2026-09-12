/**
 * DESIGN_SYSTEM §5 — time in the report is always relative to session start.
 * `t` is seconds. Under an hour: `+04:12`. From an hour: `+1:04:12`.
 */
export function relTime(t: number): string {
  const total = Math.max(0, Math.floor(t))
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  const ss = String(s).padStart(2, "0")
  if (h > 0) return `+${h}:${String(m).padStart(2, "0")}:${ss}`
  return `+${String(m).padStart(2, "0")}:${ss}`
}

const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * Two units, never the smaller one once a larger has appeared: past an hour the
 * seconds are noise — `134m 12s` is a number nobody reads — and past a day the
 * minutes are too. A session is unique per `[userId, claudeSessionId]` and grows
 * across commits, so a week-long one is ordinary and used to print `10322m31s`.
 *
 * The separator is the only thing the two columns disagree about.
 */
function twoUnits(sec: number, gap: string): string {
  const total = Math.max(0, Math.round(sec))
  const pad = (value: number): string => String(value).padStart(2, "0")

  if (total < MINUTE) return `${total}s`
  if (total < HOUR) return `${Math.floor(total / MINUTE)}m${gap}${pad(total % MINUTE)}s`
  if (total < DAY) return `${Math.floor(total / HOUR)}h${gap}${pad(Math.floor(total / MINUTE) % 60)}m`
  return `${Math.floor(total / DAY)}d${gap}${pad(Math.floor(total / HOUR) % 24)}h`
}

/** `12s` / `4m 12s` / `1h 11m` / `7d 04h` — group and session durations, pauses, stats. */
export function duration(sec: number): string {
  return twoUnits(sec, " ")
}

/** `12s` / `4m12s` / `1h11m` / `7d04h` — the denser logbook column. */
export function compactDuration(sec: number): string {
  return twoUnits(sec, "")
}

/** `now` / `12m` / `2h` / `3d` / `2w` — card and switcher age. */
export function age(iso: string, now: number): string {
  const sec = Math.max(0, (now - new Date(iso).getTime()) / 1000)
  if (sec < 60) return "now"
  if (sec < 3600) return `${Math.floor(sec / 60)}m`
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`
  if (sec < 604800) return `${Math.floor(sec / 86400)}d`
  return `${Math.floor(sec / 604800)}w`
}

/**
 * The same age inside a sentence. `age` answers "how old" in a column, where
 * the unit alone is enough; a row that says "created 12m ago" needs the word,
 * and "created now ago" is not a thing anyone writes.
 */
export function ago(iso: string, now: number): string {
  const label = age(iso, now)
  return label === "now" ? "just now" : `${label} ago`
}

export function absolute(iso: string): string {
  return new Date(iso).toISOString().replace("T", " ").slice(0, 19) + " UTC"
}

/**
 * `August 28, 14:00` — the one place the report shows a wall clock, on a
 * session header (DESIGN_SYSTEM §5). Locale and zone are pinned so the server
 * and the browser render the same string.
 */
export function sessionStamp(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
}

/**
 * `April 2, 2026` — a date with no clock, for the account screen's "member
 * since". Locale and zone are pinned for the same reason `sessionStamp` pins
 * them: the server renders this string first and the browser has to agree.
 */
export function dayStamp(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
  })
}

/**
 * `$1.42` / `$0.0125` — money. Two decimals reads as money and four as a
 * meter, which is what a spend column of sub-cent runs actually is.
 */
export function usd(value: number, digits = 2): string {
  return `$${value.toFixed(digits)}`
}

/** `1,204` — a counter wide enough to need the grouping. */
export function count(value: number): string {
  return value.toLocaleString("en-US")
}

/**
 * `840ms` / `5s` / `1m 40s` — what the pipeline measured in milliseconds.
 * Under a second it stays in milliseconds: `duration` would round it to `0s`.
 */
export function durationMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : duration(ms / 1000)
}

/** `1 CRITICAL` / `2 CRITICALS` — HOMEPAGE_SPEC §2.C. */
export function plural(n: number, word: string): string {
  return n === 1 ? word : `${word}S`
}
