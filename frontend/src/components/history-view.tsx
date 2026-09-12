"use client"

import { useState, useTransition } from "react"
import { usePathname, useRouter } from "next/navigation"
import { PanelRightClose, PanelRightOpen } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  HistoryFilters,
  WindowSelect,
  type FilterKey,
  type Filters,
} from "@/components/history-filters"
import { HistoryLog } from "@/components/history-log"
import { CategoryMix } from "@/components/category-mix"
import { SectionLabel } from "@/components/section-label"
import { ActivityPanel, AgentPanel, CleanPrPanel } from "@/components/summary-panels"
import { TrendStrip } from "@/components/trend-strip"
import { RepoSelect } from "@/components/repo-select"
import type {
  AgentKind,
  HistoryMode,
  HistoryRow,
  HistorySummary,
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

  /** The log is the screen; the panels are a side note that can step aside. */
  const [asideOpen, setAsideOpen] = useState(true)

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
      // The window the server actually answered for, not what the URL says: a
      // hand-typed `weeks` was already replaced by the fallback upstream.
      params.set("weeks", String(summary.weeks))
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
        <div
          className={cn(
            "flex flex-col gap-6 transition-[max-width] duration-base ease-isy",
            asideOpen ? "max-w-260" : "max-w-full"
          )}
        >
          <header className="flex items-center justify-between">
            <h1 className="text-display font-semibold text-fg-strong">History</h1>
            <div className="flex items-center gap-2">
              <RepoSelect
                repos={repos}
                activeRepo={filters.repo ?? null}
                onSelectRepo={(id) => onChange("repo", id ?? undefined)}
              />
              <WindowSelect
                weeks={summary.weeks}
                onChange={(weeks) => onChange("weeks", String(weeks))}
              />
              <button
                type="button"
                onClick={() => setAsideOpen((open) => !open)}
                aria-pressed={!asideOpen}
                title={asideOpen ? "Hide the side panels" : "Show the side panels"}
                className={cn(
                  "flex size-7 cursor-pointer items-center justify-center rounded-sm border border-border-subtle",
                  "text-fg-muted transition-[border-color,background-color,color] duration-fast ease-isy",
                  "hover:border-border-default hover:bg-hover hover:text-fg"
                )}
              >
                {asideOpen ? (
                  <PanelRightClose aria-hidden className="size-4" />
                ) : (
                  <PanelRightOpen aria-hidden className="size-4" />
                )}
                <span className="sr-only">
                  {asideOpen ? "Hide the side panels" : "Show the side panels"}
                </span>
              </button>
            </div>
          </header>

          <TrendStrip buckets={summary.trend} unitDays={summary.trendUnitDays} />

          <HistoryFilters
            mode={mode}
            filters={filters}
            agents={agents}
            // The sessions log has no signals, no verdict and no pull-request
            // state, so those filters do not survive the switch — left in the
            // URL they would be silently ignored and the count would not add up.
            onMode={(next) =>
              push(
                next === "sessions"
                  ? { repo: filters.repo, agent: filters.agent, weeks: filters.weeks }
                  : filters,
                next
              )
            }
            onChange={onChange}
            onClear={() => push({ repo: filters.repo }, mode)}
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

      {/* Collapses the way the transcript drawer does (`drawer.tsx`): the width
          animates and the panels stay mounted behind it, so the log widens in
          one beat instead of the column vanishing under the reader. */}
      <aside
        aria-label="Summary"
        aria-hidden={!asideOpen}
        inert={!asideOpen || undefined}
        className={cn(
          "sticky top-0 h-fit shrink-0 self-start overflow-hidden bg-canvas",
          "transition-[width] duration-base ease-isy",
          asideOpen ? "w-[var(--layout-aside)] border-l border-border-default" : "w-0"
        )}
      >
        <div className="flex w-[var(--layout-aside)] flex-col gap-6 px-5 py-6">
          <CategoryMix
            items={summary.categories}
            active={filters.category}
            // The chip row and the panel are two handles on one filter, so the
            // click lands in the URL like every other one. It also lands in the
            // runs log: the sessions log has no category to filter on, and a
            // click that silently did nothing is worse than one that switches.
            onSelect={(category) => push({ ...filters, category }, "prs")}
          />
          <AgentPanel
            agents={summary.agents}
            active={filters.agent}
            // Unlike a category, an agent means something in both logs — a
            // session has one — so this click leaves the mode where it is.
            onSelect={(agent) => onChange("agent", agent)}
          />
          <CleanPrPanel data={summary.cleanPrs} />
          <ActivityPanel spend={summary.spend} />
        </div>
      </aside>
    </div>
  )
}
