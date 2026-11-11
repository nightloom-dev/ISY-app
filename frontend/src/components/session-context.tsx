"use client"

import { createContext, useContext } from "react"

/** What a section skipped, so an absolute stamp can put it back. */
export type SessionPause = { t: number; gapSec: number }

/**
 * DESIGN_SYSTEM §5 - the feed only ever shows time relative to session start,
 * but the absolute timestamp still has to be reachable from a tooltip. Passing
 * it through context keeps the component props exactly as COMPONENTS.md
 * specifies them.
 */
const SessionStartContext = createContext<{
  startedAt: string
  pauses: readonly SessionPause[]
} | null>(null)

export function SessionStartProvider({
  startedAt,
  pauses,
  children,
}: {
  startedAt: string
  pauses: readonly SessionPause[]
  children: React.ReactNode
}) {
  return (
    <SessionStartContext.Provider value={{ startedAt, pauses }}>
      {children}
    </SessionStartContext.Provider>
  )
}

export function useAbsoluteTime(t: number): string | null {
  const session = useContext(SessionStartContext)
  if (!session) return null
  // The scale counts active time, so the wall clock is the row's `t` plus every
  // pause above it - otherwise a tooltip under a night would be hours early.
  const skipped = session.pauses.reduce(
    (total, pause) => (pause.t < t ? total + pause.gapSec : total),
    0
  )
  const at = new Date(new Date(session.startedAt).getTime() + (t + skipped) * 1000)
  return at.toISOString().replace("T", " ").slice(0, 19) + " UTC"
}
