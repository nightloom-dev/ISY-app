import { redirect } from "next/navigation"

import { AutoRefresh } from "@/components/auto-refresh"
import { TriageView } from "@/components/triage-view"
import { Unauthorized, api } from "@/lib/api"
import { age } from "@/lib/format"
import { parseView } from "@/lib/isy"
import type {
  ActivePR,
  DashboardView,
  HotSpot,
  LogbookRow,
  SystemStatusData,
  ViewCounts,
} from "@/lib/isy"
import { requestNow } from "@/lib/now"
import { dashboardHref, signInHref } from "@/lib/routes"

/** The first page of the archive; "Load more" fetches the rest by offset. */
const HISTORY_LIMIT = 100

type Repo = { id: string; name: string; active: number }

async function load(view: DashboardView, repo: string | null) {
  // The repository filter is the server's too: the tab counts are computed over
  // what it left, and the archive is paged, so filtering in the browser would
  // leave both disagreeing with the list.
  const scope = repo ? `&repo=${encodeURIComponent(repo)}` : ""
  return Promise.all([
    api<{ prs: ActivePR[]; counts: ViewCounts }>(
      `/api/v1/prs?view=${view}${scope}`
    ),
    api<{ repos: Repo[] }>("/api/v1/repos"),
    api<{ rows: LogbookRow[]; total: number; counts: ViewCounts }>(
      `/api/v1/history?limit=${HISTORY_LIMIT}&view=${view}${scope}`
    ),
    api<{ items: HotSpot[]; sessions: number }>("/api/v1/hotspots?window=6h"),
    api<SystemStatusData>("/api/v1/system"),
  ])
}

export default async function TriagePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; repo?: string }>
}) {
  const now = requestNow()
  const query = await searchParams
  const view = parseView(query.view)
  const repo = query.repo ?? null

  let data: Awaited<ReturnType<typeof load>>
  try {
    data = await load(view, repo)
  } catch (error) {
    // Signed in at the sign-in page, the visitor comes back to the tab and
    // the repository they were looking at, not to the default view.
    if (error instanceof Unauthorized)
      redirect(signInHref(dashboardHref({ view, repo })))
    throw error
  }

  const [{ prs, counts: activeCounts }, { repos }, history, hotspots, system] =
    data
  // HOMEPAGE_SPEC §3 — nothing has ever been analysed, so the archive is
  // hidden. Counted over both tabs: an account whose every pull request came
  // back clean has been analysed plenty, and must not be shown the onboarding.
  // Never with a repository filter on: the counts are scoped to it then, and a
  // quiet repository is not a new account.
  const firstRun =
    repo === null &&
    activeCounts.work + activeCounts.clean === 0 &&
    history.counts.work + history.counts.clean === 0

  return (
    <>
      <TriageView
        // Remounted per tab and per repository: the pages "Load more" fetched
        // belong to the scope they were fetched for, and carrying them across
        // would mix the halves.
        key={`${view}:${repo ?? ""}`}
        repos={repos}
        activeRepo={repo}
        active={prs}
        logbook={history.rows}
        logbookTotal={history.total}
        view={view}
        activeCounts={activeCounts}
        hotSpots={hotspots.items}
        hotSpotSessions={hotspots.sessions}
        system={{
          ...system,
          lastSyncAt: system.lastSyncAt ? age(system.lastSyncAt, now) : "never",
        }}
        switcherItems={prs}
        now={now}
        firstRun={firstRun}
      />
      {/* Realtime is out of scope (HOMEPAGE_SPEC §7); a poll covers pending → ready. */}
      <AutoRefresh seconds={30} />
    </>
  )
}
