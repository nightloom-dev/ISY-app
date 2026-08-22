import { TriageView } from "@/components/triage-view"
import {
  activePRs,
  HOT_SPOTS,
  HOT_SPOT_SESSIONS,
  LOGBOOK_ALL,
  REPOS,
  SYSTEM,
  switcherPRs,
} from "@/lib/mock"
import { requestNow } from "@/lib/now"

export default async function TriagePage({ searchParams }: PageProps<"/">) {
  // `state` only picks which mock fixture to render — the three triage screens
  // in the pen.dev document share one route.
  const { state } = await searchParams
  const now = requestNow()
  const firstRun = state === "first-run"
  const empty = firstRun || state === "empty"

  return (
    <TriageView
      repos={REPOS}
      active={empty ? [] : activePRs(now)}
      logbook={firstRun ? [] : LOGBOOK_ALL}
      hotSpots={firstRun ? [] : HOT_SPOTS}
      hotSpotSessions={HOT_SPOT_SESSIONS}
      system={SYSTEM}
      switcherItems={switcherPRs(now)}
      now={now}
      firstRun={firstRun}
    />
  )
}
