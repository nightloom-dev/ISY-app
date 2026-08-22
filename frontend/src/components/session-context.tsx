"use client"

import { createContext, useContext } from "react"

/**
 * DESIGN_SYSTEM §5 — the feed only ever shows time relative to session start,
 * but the absolute timestamp still has to be reachable from a tooltip. Passing
 * it through context keeps the component props exactly as COMPONENTS.md
 * specifies them.
 */
const SessionStartContext = createContext<string | null>(null)

export function SessionStartProvider({
  startedAt,
  children,
}: {
  startedAt: string
  children: React.ReactNode
}) {
  return (
    <SessionStartContext.Provider value={startedAt}>
      {children}
    </SessionStartContext.Provider>
  )
}

export function useAbsoluteTime(t: number): string | null {
  const startedAt = useContext(SessionStartContext)
  if (!startedAt) return null
  const at = new Date(new Date(startedAt).getTime() + t * 1000)
  return at.toISOString().replace("T", " ").slice(0, 19) + " UTC"
}
