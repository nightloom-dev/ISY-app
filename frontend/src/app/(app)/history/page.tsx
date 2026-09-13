import { redirect } from "next/navigation"

import { HistoryView } from "@/components/history-view"
import { LockedPreview } from "@/components/upsell"
import { WaitlistScreen } from "@/components/waitlist-screen"
import type { Filters } from "@/components/history-filters"
import { PlanRequired, Unauthorized, Waitlisted, api } from "@/lib/api"
import { DEMO_HISTORY } from "@/lib/demo-history"
import { DEFAULT_HISTORY_WEEKS, HISTORY_WINDOWS } from "@/lib/isy"
import type {
  HistoryMode,
  HistoryRow,
  HistorySummary,
  SessionLogRow,
  SystemStatusData,
} from "@/lib/isy"
import { signInHref } from "@/lib/routes"

/** The first page of the log; "Load more" fetches the rest by offset. */
const LIMIT = 40

type Repo = { id: string; name: string; active: number }

const KEYS = [
  "repo",
  "agent",
  "category",
  "severity",
  "verdict",
  "state",
  "file",
  "weeks",
] as const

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

  // One window for the screen: the log, the trend and every panel are counted
  // over the same weeks, and an unknown value in the URL falls back rather than
  // reaching the server.
  const asked = Number(filters.weeks)
  const weeks = HISTORY_WINDOWS.some((option) => option.weeks === asked)
    ? asked
    : DEFAULT_HISTORY_WEEKS

  // The screen's own URL, rebuilt: a server component has none, and a sign-in
  // that dropped the filters would send the reader back to a different log.
  const here = new URLSearchParams({ mode })
  for (const [key, value] of Object.entries(filters)) if (value) here.set(key, value)
  here.set("weeks", String(weeks))

  const query = new URLSearchParams(here)
  query.set("limit", String(LIMIT))

  // The summary follows the repository and the window and nothing else: a trend
  // that moved because the reader picked one severity would be a trend of the
  // filter. Both are already in `query`, which is where the log reads them from.
  const summaryParams = new URLSearchParams({ weeks: String(weeks) })
  if (filters.repo) summaryParams.set("repo", filters.repo)

  let data: [
    { rows: HistoryRow[] | SessionLogRow[]; total: number },
    { repos: Repo[] },
    HistorySummary,
    SystemStatusData,
  ]
  try {
    data = await Promise.all([
      api<{ rows: HistoryRow[] | SessionLogRow[]; total: number }>(`/api/v1/history?${query}`),
      api<{ repos: Repo[] }>("/api/v1/repos"),
      api<HistorySummary>(`/api/v1/history/summary?${summaryParams}`),
      api<SystemStatusData>("/api/v1/system"),
    ])
  } catch (error) {
    if (error instanceof Unauthorized) redirect(signInHref(`/history?${here}`))
    if (error instanceof Waitlisted) return <WaitlistScreen />
    // The three history routes are guarded on the server (`requirePaid`), so
    // there is no version of this page to render from the account's own data.
    // What is behind the card is the demo fixture, not a thinner history.
    if (error instanceof PlanRequired) {
      return (
        <LockedPreview
          title="Unlock Session History"
          features={[
            "Every run and session, open and closed — not just the last 24 hours",
            "Run chains with the signal delta between pushes",
            "Trend, categories and agent comparison over up to 52 weeks",
          ]}
        >
          <HistoryView {...DEMO_HISTORY} />
        </LockedPreview>
      )
    }
    throw error
  }

  const [log, { repos }, summary, system] = data

  return (
    <HistoryView
      mode={mode}
      filters={filters}
      rows={log.rows}
      total={log.total}
      repos={repos}
      agents={system.agentsSeen}
      summary={summary}
    />
  )
}
