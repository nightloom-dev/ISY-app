import { ReportView } from "@/components/report-view"
import { REPORT, REPORT_EMPTY, switcherPRs } from "@/lib/mock"
import { requestNow } from "@/lib/now"

export default async function ReportPage({ params }: PageProps<"/pr/[id]">) {
  const { id } = await params
  const report = id === "138" ? REPORT_EMPTY : REPORT
  const now = requestNow()

  return (
    <ReportView
      sessionId={report.sessionId}
      startedAt={report.startedAt}
      pr={report.pr}
      breadcrumbRepo={report.breadcrumbRepo}
      friction={report.friction}
      feed={report.feed}
      transcript={report.transcript}
      switcherItems={switcherPRs(now)}
      now={now}
    />
  )
}
