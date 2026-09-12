import { redirect } from "next/navigation"

import { HistoryView } from "@/components/history-view"
import type { Filters } from "@/components/history-filters"
import { SIGN_IN_PATH, Unauthorized, api } from "@/lib/api"
import type {
  HistoryMode,
  HotSpotPeriod,
  HistoryRow,
  HistorySummary,
  HotSpot,
  SessionLogRow,
  SystemStatusData,
} from "@/lib/isy"

/** The first page of the log; "Load more" fetches the rest by offset. */
const LIMIT = 40
/** How far back the hot files on this screen look — the long window, not the triage one. */
const HOT_SPOT_WINDOW: HotSpotPeriod = "1m"

type Repo = { id: string; name: string; active: number }

const KEYS = ["repo", "agent", "category", "severity", "verdict", "state", "window"] as const

function readFilters(params: Record<string, string | string[] | undefined>): Filters {
  const filters: Filters = {}
  for (const key of KEYS) {
    const value = params[key]
    if (typeof value === "string" && value.length > 0) filters[key] = value
  }
  return filters
}

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const params = await searchParams
  const mode: HistoryMode = params.mode === "sessions" ? "sessions" : "prs"
  const filters = readFilters(params)

  const query = new URLSearchParams({ mode, limit: String(LIMIT) })
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value)

  // The summary follows the repository filter and nothing else: a trend that
  // moved because the reader picked one severity would be a trend of the filter.
  const summaryQuery = filters.repo ? `?repo=${encodeURIComponent(filters.repo)}` : ""

  let data: [
    { rows: HistoryRow[] | SessionLogRow[]; total: number },
    { repos: Repo[] },
    HistorySummary,
    { items: HotSpot[]; sessions: number },
    SystemStatusData,
  ]
  try {
    data = await Promise.all([
      api<{ rows: HistoryRow[] | SessionLogRow[]; total: number }>(`/api/v1/history?${query}`),
      api<{ repos: Repo[] }>("/api/v1/repos"),
      api<HistorySummary>(`/api/v1/history/summary${summaryQuery}`),
      api<{ items: HotSpot[]; sessions: number }>(`/api/v1/hotspots?window=${HOT_SPOT_WINDOW}`),
      api<SystemStatusData>("/api/v1/system"),
    ])
  } catch (error) {
    if (error instanceof Unauthorized) redirect(SIGN_IN_PATH)
    throw error
  }

  const [log, { repos }, summary, hotspots, system] = data

  return (
    <HistoryView
      mode={mode}
      filters={filters}
      rows={log.rows}
      total={log.total}
      repos={repos}
      agents={system.agentsSeen}
      summary={summary}
      hotSpots={hotspots.items}
      hotSpotSessions={hotspots.sessions}
      hotSpotPeriod={HOT_SPOT_WINDOW}
    />
  )
}
