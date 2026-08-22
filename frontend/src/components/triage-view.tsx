"use client"

import { useMemo, useState } from "react"
import Link from "next/link"

import type { Severity } from "@/lib/isy"
import type { ActivePR, PRSummary } from "@/lib/mock"
import { HotSpots } from "@/components/hot-spots"
import { Logbook, type LogbookRowProps } from "@/components/logbook"
import { PageHeader } from "@/components/page-header"
import { PRSwitcher } from "@/components/pr-switcher"
import type { Repo } from "@/components/repo-select"
import { SectionLabel } from "@/components/section-label"
import { SystemStatus, type SystemStatusProps } from "@/components/system-status"
import { WidePRCard } from "@/components/wide-pr-card"

export interface TriageViewProps {
  repos: Repo[]
  active: ActivePR[]
  logbook: (LogbookRowProps & { id: string })[]
  hotSpots: { path: string; failures: number; dominant: Severity }[]
  hotSpotSessions: number
  system: SystemStatusProps
  switcherItems: PRSummary[]
  now: number
  /** First run: nothing has ever been analysed, so the archive is hidden. */
  firstRun?: boolean
}

export function TriageView({
  repos,
  active,
  logbook,
  hotSpots,
  hotSpotSessions,
  system,
  switcherItems,
  now,
  firstRun = false,
}: TriageViewProps) {
  const [activeRepo, setActiveRepo] = useState<string | null>(null)
  const [switcherOpen, setSwitcherOpen] = useState(false)

  const cards = useMemo(
    () => (activeRepo ? active.filter((pr) => pr.repo === activeRepo) : active),
    [active, activeRepo]
  )
  const rows = useMemo(
    () =>
      activeRepo ? logbook.filter((row) => row.repo === activeRepo) : logbook,
    [logbook, activeRepo]
  )

  return (
    <div className="flex min-h-full">
      <div className="min-w-0 flex-1 px-8 py-6">
        <div className="flex max-w-260 flex-col gap-6">
          <div className="relative">
            <PageHeader
              repos={repos}
              activeRepo={activeRepo}
              onSelectRepo={setActiveRepo}
            />
            <PRSwitcher
              items={switcherItems}
              now={now}
              open={switcherOpen}
              onOpenChange={setSwitcherOpen}
              className="absolute top-full left-0 mt-2"
            />
          </div>

          <section className="flex flex-col gap-3">
            <SectionLabel label="Active" count={cards.length} />
            {cards.length === 0 ? (
              <EmptyActive firstRun={firstRun} />
            ) : (
              <div className="flex flex-col gap-3">
                {cards.map((pr) => (
                  <WidePRCard key={pr.id} {...pr} now={now} />
                ))}
              </div>
            )}
          </section>

          {!firstRun && (
            <section id="history" className="flex flex-col gap-3">
              <SectionLabel
                label="History"
                count={`${rows.length} closed`}
                rule
              />
              <Logbook rows={rows} total={rows.length} />
            </section>
          )}
        </div>
      </div>

      <aside className="sticky top-0 flex h-fit w-[var(--layout-aside)] shrink-0 flex-col gap-6 self-start border-l border-border-default bg-canvas px-5 py-6">
        <HotSpots window="week" items={hotSpots} sessions={hotSpotSessions} />
        <SystemStatus {...system} />
      </aside>
    </div>
  )
}

/** HOMEPAGE_SPEC §3 */
function EmptyActive({ firstRun }: { firstRun: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-border-subtle p-8 text-center">
      <p className="text-body text-fg">No open pull requests</p>
      {firstRun ? (
        <p className="text-meta text-fg-muted">
          <Link href="/settings" className="text-fg underline">
            Connect a repository
          </Link>{" "}
          to get started.
        </p>
      ) : (
        <p className="text-meta text-fg-muted">
          ISY posts a report when an agent opens or updates a PR.
        </p>
      )}
    </div>
  )
}
