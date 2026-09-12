import { redirect } from "next/navigation"

import { AutoRefresh } from "@/components/auto-refresh"
import { TriageView } from "@/components/triage-view"
import { WaitlistScreen } from "@/components/waitlist-screen"
import { Unauthorized, Waitlisted, api } from "@/lib/api"
import { age } from "@/lib/format"
import { parseView } from "@/lib/isy"
import type {
  ActivePR,
  DashboardView,
  HotSpot,
  SystemStatusData,
  ViewCounts,
} from "@/lib/isy"
import { requestNow } from "@/lib/now"
import { dashboardHref, signInHref } from "@/lib/routes"

/** `locked` on every repository the plan may not open (`account.ts:visibleRepos`). */
type Repo = { id: string; name: string; active: number; locked: boolean }

async function load(view: DashboardView, repo: string | null) {
  // The repository filter is the server's too: the tab counts are computed over
  // what it left, so filtering in the browser would leave them disagreeing with
  // the list.
  const scope = repo ? `&repo=${encodeURIComponent(repo)}` : ""
  return Promise.all([
    api<{ prs: ActivePR[]; counts: ViewCounts }>(
      `/api/v1/prs?view=${view}${scope}`
    ),
    api<{ repos: Repo[] }>("/api/v1/repos"),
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
    if (error instanceof Waitlisted) return <WaitlistScreen />
    throw error
  }

  const [{ prs, counts: activeCounts }, { repos }, hotspots, system] = data
  // The plan is a fact from the server, not a default in a prop: the lock in
  // the hot spots period switcher is drawn from it, and the same value clamps
  // the window in `/api/v1/hotspots`.
  const { tier, ...systemStatus } = system
  // HOMEPAGE_SPEC §3 — nothing has ever been analysed, so the empty state is
  // the install instructions rather than "nothing interesting here". Counted
  // over both tabs: an account whose every pull request came back clean has
  // been analysed plenty, and must not be shown the onboarding. Never with a
  // repository filter on: the counts are scoped to it then, and a quiet
  // repository is not a new account.
  // `analysedEver` rides on /api/v1/system: the history route it used to be
  // counted from needs a paid plan, and the dashboard is on every plan.
  const firstRun =
    repo === null &&
    activeCounts.work + activeCounts.clean === 0 &&
    !system.analysedEver

  return (
    <>
      <TriageView
        // Remounted per tab and per repository: the hot-spot period the reader
        // picked belongs to the scope it was picked in.
        key={`${view}:${repo ?? ""}`}
        repos={repos}
        activeRepo={repo}
        active={prs}
        view={view}
        activeCounts={activeCounts}
        hotSpots={hotspots.items}
        hotSpotSessions={hotspots.sessions}
        system={{
          ...systemStatus,
          lastSyncAt: system.lastSyncAt ? age(system.lastSyncAt, now) : "never",
        }}
        tier={tier}
        switcherItems={prs}
        now={now}
        firstRun={firstRun}
      />
      {/* Realtime is out of scope (HOMEPAGE_SPEC §7); a poll covers pending → ready. */}
      <AutoRefresh seconds={30} />
    </>
  )
}
