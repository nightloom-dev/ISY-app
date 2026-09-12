"use client"

import { useState, useTransition } from "react"
import { usePathname, useRouter } from "next/navigation"

import { HistoryFilters, type FilterKey, type Filters } from "@/components/history-filters"
import { HistoryLog } from "@/components/history-log"
import { HotSpots } from "@/components/hot-spots"
import { SectionLabel } from "@/components/section-label"
import { FollowThroughPanel, SpendPanel } from "@/components/spend-panel"
import { TrendStrip } from "@/components/trend-strip"
import { RepoSelect } from "@/components/repo-select"
import type {
  AgentKind,
  HotSpotPeriod,
  UserTier,
  HistoryMode,
  HistoryRow,
  HistorySummary,
  HotSpot,
  RunRow,
  SessionLogRow,
} from "@/lib/isy"

/** What one "Load more" pulls. */
const PAGE = 20

export interface HistoryViewProps {
  mode: HistoryMode
  filters: Filters
  rows: HistoryRow[] | SessionLogRow[]
  total: number
  repos: { id: string; name: string; active: number }[]
  agents: AgentKind[]
  summary: HistorySummary
  hotSpots: HotSpot[]
  hotSpotSessions: number
  /** The window the server already answered for; the switcher refetches. */
  hotSpotPeriod: HotSpotPeriod
  tier?: UserTier
}

/**
 * The history screen.
 *
 * Filters live in the URL and are applied by the server (`/api/v1/history`), so
 * a filtered log can be pasted into a chat and `total` is the size of what the
 * filter left rather than of the table. Only paging and the run chains are
 * fetched from the browser: both are a reader asking for more of what is
 * already on screen.
 */
export function HistoryView({
  mode,
  filters,
  rows,
  total,
  repos,
  agents,
  summary,
  hotSpots,
  hotSpotSessions,
  hotSpotPeriod,
  tier = "free",
}: HistoryViewProps) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, startTransition] = useTransition()
  const [loading, setLoading] = useState(false)
  /**
   * Pages fetched past the one the server rendered, tagged with the query they
   * belong to. Derived rather than reset in an effect: when the filters change
   * the server sends a new first page, and the old tail is simply not ours.
   */
  const [paged, setPaged] = useState<{
    query: string
    rows: (HistoryRow | SessionLogRow)[]
  }>({ query: "", rows: [] })

  const [period, setPeriod] = useState<HotSpotPeriod>(hotSpotPeriod)
  const [spots, setSpots] = useState<{
    period: HotSpotPeriod
    items: HotSpot[]
    sessions: number
  } | null>(null)
  const [loadingSpots, setLoadingSpots] = useState(false)

  const query = JSON.stringify([mode, filters])
  const extra = paged.query === query ? paged.rows : []
  const shown = [...rows, ...extra] as HistoryRow[] | SessionLogRow[]
  const canLoadMore = shown.length < total

  const push = (next: Filters, nextMode: HistoryMode) => {
    const params = new URLSearchParams()
    if (nextMode !== "prs") params.set("mode", nextMode)
    for (const [key, value] of Object.entries(next)) if (value) params.set(key, value)
    const search = params.toString()
    startTransition(() => router.replace(search ? `${pathname}?${search}` : pathname))
  }

  const onChange = (key: FilterKey, value: string | undefined) =>
    push({ ...filters, [key]: value }, mode)

  const loadMore = async () => {
    if (loading || !canLoadMore) return
    setLoading(true)
    try {
      const params = new URLSearchParams({
        mode,
        limit: String(PAGE),
        offset: String(shown.length),
      })
      for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
      const response = await fetch(`/api/v1/history?${params}`)
      if (!response.ok) return
      const page = (await response.json()) as { rows: (HistoryRow | SessionLogRow)[] }
      setPaged((held) => ({
        query,
        rows: held.query === query ? [...held.rows, ...page.rows] : page.rows,
      }))
    } finally {
      setLoading(false)
    }
  }

  const selectPeriod = async (next: HotSpotPeriod) => {
    if (next === period) return
    setPeriod(next)
    setLoadingSpots(true)
    try {
      const response = await fetch(`/api/v1/hotspots?window=${next}`)
      if (!response.ok) return
      const data = (await response.json()) as { items: HotSpot[]; sessions: number }
      setSpots({ period: next, items: data.items, sessions: data.sessions })
    } finally {
      setLoadingSpots(false)
    }
  }

  const loadRuns = async (repo: string, number: number): Promise<RunRow[]> => {
    const response = await fetch(
      `/api/v1/history/runs?repo=${encodeURIComponent(repo)}&pr=${number}`
    )
    if (!response.ok) return []
    return ((await response.json()) as { runs: RunRow[] }).runs
  }

  return (
    <div className="flex min-h-full">
      <div className="min-w-0 flex-1 px-8 py-6">
        <div className="flex max-w-260 flex-col gap-6">
          <header className="flex items-center justify-between">
            <h1 className="text-display font-semibold text-fg-strong">History</h1>
            <RepoSelect
              repos={repos}
              activeRepo={filters.repo ?? null}
              onSelectRepo={(id) => onChange("repo", id ?? undefined)}
            />
          </header>

          <TrendStrip buckets={summary.trend} />

          <HistoryFilters
            mode={mode}
            filters={filters}
            repos={repos}
            agents={agents}
            // The sessions log has no signals, no verdict and no pull-request
            // state, so those filters do not survive the switch — left in the
            // URL they would be silently ignored and the count would not add up.
            onMode={(next) =>
              push(
                next === "sessions"
                  ? { repo: filters.repo, agent: filters.agent, window: filters.window }
                  : filters,
                next
              )
            }
            onChange={onChange}
            onClear={() => push({}, mode)}
          />

          <section className="flex flex-col gap-3">
            <SectionLabel
              label={mode === "prs" ? "Runs" : "Sessions"}
              count={pending ? "…" : total}
              rule
            />
            <HistoryLog
              mode={mode}
              rows={shown}
              total={total}
              canLoadMore={canLoadMore}
              loading={loading}
              onLoadMore={() => void loadMore()}
              onLoadRuns={loadRuns}
            />
          </section>
        </div>
      </div>

      <aside className="sticky top-0 flex h-fit w-[var(--layout-aside)] shrink-0 flex-col gap-6 self-start border-l border-border-default bg-canvas px-5 py-6">
        <HotSpots
          items={spots?.period === period ? spots.items : hotSpots}
          sessions={spots?.period === period ? spots.sessions : hotSpotSessions}
          tier={tier}
          period={period}
          onSelectPeriod={selectPeriod}
          loading={loadingSpots}
        />
        <FollowThroughPanel data={summary.followThrough} />
        <SpendPanel spend={summary.spend} />
      </aside>
    </div>
  )
}
