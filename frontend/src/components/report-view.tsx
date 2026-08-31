"use client"

import { useCallback, useMemo, useState } from "react"

import { SEVERITY_ORDER, type ReportSession, type Severity } from "@/lib/isy"
import type { PRSummary, TranscriptMessageData } from "@/lib/isy"
import { Breadcrumbs } from "@/components/breadcrumbs"
import { Drawer } from "@/components/drawer"
import { Feed, FeedEmpty } from "@/components/feed"
import { SessionDivider, SessionEndMark } from "@/components/session-divider"
import { SessionStartProvider } from "@/components/session-context"
import { SummaryPanel } from "@/components/summary-panel"

/** `sessionId` rides along so the drawer names the session that was clicked. */
type Selection =
  | { kind: "node"; id: string; sessionId: string; anchorId: string | null }
  | { kind: "insight"; id: string; sessionId: string; anchorId: string; severity: Severity }
  | null

export interface ReportViewProps {
  pr: { title: string; repo: string; number: number; url: string }
  breadcrumbRepo: string
  friction: { score: number; iterations: number; durationSec: number; tokens?: number }
  sessions: ReportSession[]
  transcript: TranscriptMessageData[]
  switcherItems: PRSummary[]
  now: number
}

export function ReportView({
  pr,
  breadcrumbRepo,
  friction,
  sessions,
  transcript,
  switcherItems,
  now,
}: ReportViewProps) {
  const [selection, setSelection] = useState<Selection>(null)
  const [activeFilters, setActiveFilters] = useState<Set<Severity>>(
    () => new Set(SEVERITY_ORDER)
  )

  const counts = useMemo(() => {
    const base: Record<Severity, number> = {
      critical: 0,
      friction: 0,
      assumption: 0,
    }
    for (const session of sessions) {
      for (const item of session.items) {
        if (item.type === "insight") base[item.severity] += 1
      }
    }
    return base
  }, [sessions])

  const toggleFilter = useCallback((s: Severity) => {
    setActiveFilters((prev) => {
      const next = new Set(prev)
      if (next.has(s)) next.delete(s)
      else next.add(s)
      return next
    })
  }, [])

  // Clicking the node that is already open closes the drawer (COMPONENTS §G).
  const selectNode = useCallback((id: string, sessionId: string) => {
    setSelection((prev) =>
      prev?.id === id ? null : { kind: "node", id, sessionId, anchorId: null }
    )
  }, [])

  const openInsight = useCallback(
    (id: string, sessionId: string) => {
      const insight = sessions
        .flatMap((session) => session.items)
        .find((item) => item.type === "insight" && item.id === id)
      if (!insight || insight.type !== "insight") return
      setSelection((prev) =>
        prev?.id === id
          ? null
          : {
              kind: "insight",
              id,
              sessionId,
              anchorId: insight.anchorId,
              severity: insight.severity,
            }
      )
    },
    [sessions]
  )

  const open = selection !== null
  const empty = sessions.every((session) => session.items.length === 0)

  return (
    <div className="flex h-full">
      <SummaryPanel
        pr={pr}
        friction={friction}
        counts={counts}
        activeFilters={activeFilters}
        onToggleFilter={toggleFilter}
        collapsed={open}
      />

      <div className="flex min-w-0 flex-1 justify-center overflow-y-auto pt-6">
        <div className="flex w-full max-w-220 flex-col">
          <Breadcrumbs
            repo={breadcrumbRepo}
            number={pr.number}
            title={pr.title}
            switcherItems={switcherItems}
            now={now}
          />
          {empty && <FeedEmpty />}
          {sessions.map((session, index) => (
            // Time in a section is relative to that section's start, so each
            // gets its own provider rather than the report having one clock —
            // and the pauses that clock skipped, for the absolute stamps.
            <SessionStartProvider
              key={session.id}
              startedAt={session.startedAt}
              pauses={session.items.filter((item) => item.type === "pause")}
            >
              <SessionDivider
                index={session.index}
                startedAt={session.startedAt}
                durationSec={session.durationSec}
                agent={session.agent}
                model={session.model}
                first={index === 0}
              />
              <Feed
                items={session.items}
                activeFilters={activeFilters}
                selectedId={selection?.id ?? null}
                onSelectNode={(id) => selectNode(id, session.id)}
                onOpenInsight={(id) => openInsight(id, session.id)}
              />
              <SessionEndMark t={session.endedAtSec} />
            </SessionStartProvider>
          ))}
        </div>
      </div>

      <Drawer
        open={open}
        anchorId={selection?.kind === "insight" ? selection.anchorId : null}
        anchorSeverity={
          selection?.kind === "insight" ? selection.severity : undefined
        }
        messages={transcript}
        sessionId={selection?.sessionId ?? ""}
        onClose={() => setSelection(null)}
      />
  </div>
  )
}
