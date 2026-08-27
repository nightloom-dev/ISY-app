"use client"

import { useMemo, useState } from "react"
import Link from "next/link"

import type { ActivePR, HotSpot, LogbookRow, PRSummary } from "@/lib/isy"
import { HotSpots } from "@/components/hot-spots"
import { Logbook } from "@/components/logbook"
import { PageHeader } from "@/components/page-header"
import { PRSwitcher } from "@/components/pr-switcher"
import type { Repo } from "@/components/repo-select"
import { SectionLabel } from "@/components/section-label"
import { SystemStatus, type SystemStatusProps } from "@/components/system-status"
import { WidePRCard } from "@/components/wide-pr-card"

/** What one "Load more" pulls from the archive. */
const HISTORY_PAGE = 20

export interface TriageViewProps {
  repos: Repo[]
  active: ActivePR[]
  logbook: LogbookRow[]
  /** Rows the archive holds in total, which is more than the page loaded. */
  logbookTotal: number
  hotSpots: HotSpot[]
  hotSpotSessions: number
  system: SystemStatusProps
  switcherItems: PRSummary[]
  now: number
  /** First run: nothing has ever been analysed, so the archive is hidden. */
  firstRun?: boolean
}

export function TriageView({
  repos,
  active,
  logbook,
  logbookTotal,
  hotSpots,
  hotSpotSessions,
  system,
  switcherItems,
  now,
  firstRun = false,
}: TriageViewProps) {
  const [activeRepo, setActiveRepo] = useState<string | null>(null)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  /**
   * Pages fetched past the one the server rendered. Kept apart from the prop so
   * the 30-second refresh can replace the first page without duplicating rows —
   * the overlap is dropped by id below.
   */
  const [extra, setExtra] = useState<LogbookRow[]>([])
  const [loading, setLoading] = useState(false)

  const loaded = useMemo(() => {
    const seen = new Set(logbook.map((row) => row.id))
    return [...logbook, ...extra.filter((row) => !seen.has(row.id))]
  }, [logbook, extra])

  const cards = useMemo(
    () => (activeRepo ? active.filter((pr) => pr.repo === activeRepo) : active),
    [active, activeRepo]
  )
  const rows = useMemo(
    () => (activeRepo ? loaded.filter((row) => row.repo === activeRepo) : loaded),
    [loaded, activeRepo]
  )

  // The server's total counts every repository. With a filter on, the only
  // honest count is what the filter left, or the header reads "347 closed" over
  // three rows.
  const total = activeRepo ? rows.length : logbookTotal
  const canLoadMore = loaded.length < logbookTotal

  const loadMore = async () => {
    if (loading || !canLoadMore) return
    setLoading(true)
    try {
      const response = await fetch(
        `/api/v1/history?limit=${HISTORY_PAGE}&offset=${loaded.length}`
      )
      if (!response.ok) return
      const page = (await response.json()) as { rows: LogbookRow[] }
      setExtra((previous) => [...previous, ...page.rows])
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-full">
      <div className="min-w-0 flex-1 px-8 py-6">
        <div className="flex max-w-260 flex-col gap-6">
          <div className="relative">
            <PageHeader
              repos={repos}
              activeRepo={activeRepo}
              onSelectRepo={setActiveRepo}
            />
            <PRSwitcher
              items={switcherItems}
              now={now}
              open={switcherOpen}
              onOpenChange={setSwitcherOpen}
            />
          </div>

          <section className="flex flex-col gap-3">
            <SectionLabel label="Active" count={cards.length} />
            {cards.length === 0 ? (
              <EmptyActive firstRun={firstRun} />
            ) : (
              <div className="flex flex-col gap-3">
                {cards.map((pr) => (
                  <WidePRCard key={pr.id} {...pr} now={now} />
                ))}
              </div>
            )}
          </section>

          {!firstRun && (
            <section id="history" className="flex flex-col gap-3">
              <SectionLabel label="History" count={`${total} closed`} rule />
              <Logbook
                rows={rows}
                total={total}
                canLoadMore={canLoadMore}
                onLoadMore={loadMore}
              />
            </section>
          )}
        </div>
      </div>

      <aside className="sticky top-0 flex h-fit w-[var(--layout-aside)] shrink-0 flex-col gap-6 self-start border-l border-border-default bg-canvas px-5 py-6">
        <HotSpots window="week" items={hotSpots} sessions={hotSpotSessions} />
        <SystemStatus {...system} />
      </aside>
    </div>
  )
}

/** HOMEPAGE_SPEC §3 */
function EmptyActive({ firstRun }: { firstRun: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-border-subtle p-8 text-center">
      <p className="text-body text-fg">No open pull requests</p>
      {firstRun ? (
        <p className="text-meta text-fg-muted">
          <Link href="/settings" className="text-fg underline">
            Connect a repository
          </Link>{" "}
          to get started.
        </p>
      ) : (
        <p className="text-meta text-fg-muted">
          ISY posts a report when an agent opens or updates a PR.
        </p>
      )}
    </div>
  )
}
