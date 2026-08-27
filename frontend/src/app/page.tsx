import { redirect } from "next/navigation"

import { AutoRefresh } from "@/components/auto-refresh"
import { TriageView } from "@/components/triage-view"
import { SIGN_IN_PATH, Unauthorized, api } from "@/lib/api"
import { age } from "@/lib/format"
import type {
  ActivePR,
  HotSpot,
  LogbookRow,
  SystemStatusData,
} from "@/lib/isy"
import { requestNow } from "@/lib/now"

/** As many rows as the archive reveals; "Load more" pages through what is here. */
const HISTORY_LIMIT = 100

type Repo = { id: string; name: string; active: number }

async function load() {
  return Promise.all([
    api<{ prs: ActivePR[] }>("/api/v1/prs"),
    api<{ repos: Repo[] }>("/api/v1/repos"),
    api<{ rows: LogbookRow[]; total: number }>(`/api/v1/history?limit=${HISTORY_LIMIT}`),
    api<{ items: HotSpot[]; sessions: number }>("/api/v1/hotspots?window=week"),
    api<SystemStatusData>("/api/v1/system"),
  ])
}

export default async function TriagePage() {
  const now = requestNow()

  let data: Awaited<ReturnType<typeof load>>
  try {
    data = await load()
  } catch (error) {
    if (error instanceof Unauthorized) redirect(SIGN_IN_PATH)
    throw error
  }

  const [{ prs }, { repos }, history, hotspots, system] = data
  // HOMEPAGE_SPEC §3 — nothing has ever been analysed, so the archive is hidden.
  const firstRun = prs.length === 0 && history.total === 0

  return (
    <>
      <TriageView
        repos={repos}
        active={prs}
        logbook={history.rows}
        logbookTotal={history.total}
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
