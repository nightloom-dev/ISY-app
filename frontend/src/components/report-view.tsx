"use client"

import { useCallback, useMemo, useState } from "react"

import { SEVERITY_ORDER, type FeedItem, type Severity } from "@/lib/isy"
import type { PRSummary } from "@/lib/mock"
import type { TranscriptMessageData } from "@/lib/isy"
import { Breadcrumbs } from "@/components/breadcrumbs"
import { Drawer } from "@/components/drawer"
import { Feed } from "@/components/feed"
import { SessionStartProvider } from "@/components/session-context"
import { SummaryPanel } from "@/components/summary-panel"

type Selection =
  | { kind: "node"; id: string; anchorId: string | null }
  | { kind: "insight"; id: string; anchorId: string; severity: Severity }
  | null

export interface ReportViewProps {
  sessionId: string
  startedAt: string
  pr: { title: string; repo: string; number: number; url: string }
  breadcrumbRepo: string
  friction: { score: number; iterations: number; durationSec: number; tokens?: number }
  feed: FeedItem[]
  transcript: TranscriptMessageData[]
  switcherItems: PRSummary[]
  now: number
}

export function ReportView({
  sessionId,
  startedAt,
  pr,
  breadcrumbRepo,
  friction,
  feed,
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
    for (const item of feed) {
      if (item.type === "insight") base[item.severity] += 1
    }
    return base
  }, [feed])

  const toggleFilter = useCallback((s: Severity) => {
    setActiveFilters((prev) => {
      const next = new Set(prev)
      if (next.has(s)) next.delete(s)
      else next.add(s)
      return next
    })
  }, [])

  // Clicking the node that is already open closes the drawer (COMPONENTS §G).
  const selectNode = useCallback((id: string) => {
    setSelection((prev) =>
      prev?.id === id ? null : { kind: "node", id, anchorId: null }
    )
  }, [])

  const openInsight = useCallback(
    (id: string) => {
      const insight = feed.find(
        (item) => item.type === "insight" && item.id === id
      )
      if (!insight || insight.type !== "insight") return
      setSelection((prev) =>
        prev?.id === id
          ? null
          : {
              kind: "insight",
              id,
              anchorId: insight.anchorId,
              severity: insight.severity,
            }
      )
    },
    [feed]
  )

  const open = selection !== null

  return (
    <SessionStartProvider startedAt={startedAt}>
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
            <Feed
              items={feed}
              activeFilters={activeFilters}
              selectedId={selection?.id ?? null}
              onSelectNode={selectNode}
              onOpenInsight={openInsight}
            />
          </div>
        </div>

        <Drawer
          open={open}
          anchorId={selection?.kind === "insight" ? selection.anchorId : null}
          anchorSeverity={
            selection?.kind === "insight" ? selection.severity : undefined
          }
          messages={transcript}
          sessionId={sessionId}
          onClose={() => setSelection(null)}
        />
      </div>
    </SessionStartProvider>
  )
}
