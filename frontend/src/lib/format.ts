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

/** `12s` / `4m 12s` / `1h 11m` — group and session durations, pauses, stats. */
export function duration(sec: number): string {
  const total = Math.max(0, Math.round(sec))
  if (total < 60) return `${total}s`
  // Past an hour the seconds are noise: `134m 12s` is a number nobody reads.
  if (total < 3600) return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`
  return `${Math.floor(total / 3600)}h ${String(Math.floor(total / 60) % 60).padStart(2, "0")}m`
}

/** `4m12s` — the denser logbook column. */
export function compactDuration(sec: number): string {
  const total = Math.max(0, Math.round(sec))
  if (total < 60) return `${total}s`
  return `${Math.floor(total / 60)}m${String(total % 60).padStart(2, "0")}s`
}

/** `128k` — Friction Index token count. */
export function tokens(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`
  return `${(n / 1_000_000).toFixed(1)}m`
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

/** `1 CRITICAL` / `2 CRITICALS` — HOMEPAGE_SPEC §2.C. */
export function plural(n: number, word: string): string {
  return n === 1 ? word : `${word}S`
}
