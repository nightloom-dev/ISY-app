import { notFound, redirect } from "next/navigation"

import { ReportView } from "@/components/report-view"
import { NotFound, SIGN_IN_PATH, Unauthorized, api } from "@/lib/api"
import { highlightTranscript } from "@/lib/highlight"
import type { ActivePR, ReportViewData } from "@/lib/isy"
import { requestNow } from "@/lib/now"

/**
 * The report, keyed by analysis id — the same id the sticky comment links to
 * (§9). The page itself needs no session: access is by unguessable link, and
 * the switcher is the only part that does, so a signed-out reader simply gets
 * no switcher rather than a redirect.
 */
export default async function ReportPage({ params }: PageProps<"/pr/[id]">) {
  const { id } = await params
  const now = requestNow()

  let report: ReportViewData
  try {
    report = await api<ReportViewData>(`/api/v1/reports/${encodeURIComponent(id)}`)
  } catch (error) {
    if (error instanceof Unauthorized) redirect(SIGN_IN_PATH)
    // Only a missing row is a missing page. An API that is down has to surface
    // as an error, or every outage reads as "this report never existed".
    if (error instanceof NotFound) notFound()
    throw error
  }

  let switcherItems: ActivePR[] = []
  try {
    switcherItems = (await api<{ prs: ActivePR[] }>("/api/v1/prs")).prs
  } catch {
    // Signed out, or the list is down: the report is still readable without it.
  }

  return (
    <ReportView
      sessionId={report.sessionId}
      startedAt={report.startedAt}
      pr={report.pr}
      breadcrumbRepo={report.breadcrumbRepo}
      friction={report.friction}
      feed={report.feed}
      transcript={await highlightTranscript(report.transcript)}
      switcherItems={switcherItems}
      now={now}
    />
  )
}
