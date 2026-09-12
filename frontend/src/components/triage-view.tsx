"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"

import type {
  ActivePR,
  DashboardView,
  HotSpot,
  HotSpotPeriod,
  PRSummary,
  UserTier,
  ViewCounts,
} from "@/lib/isy"
import { HotSpots } from "@/components/hot-spots"
import { PageHeader } from "@/components/page-header"
import { PRSwitcher } from "@/components/pr-switcher"
import type { Repo } from "@/components/repo-select"
import { SystemStatus, type SystemStatusProps } from "@/components/system-status"
import { dashboardHref } from "@/lib/routes"
import { ViewTabs } from "@/components/view-tabs"
import { WidePRCard } from "@/components/wide-pr-card"

export interface TriageViewProps {
  repos: Repo[]
  active: ActivePR[]
  hotSpots: HotSpot[]
  hotSpotSessions: number
  system: SystemStatusProps
  switcherItems: PRSummary[]
  /** Which tab the page was rendered for; the server already filtered to it. */
  view: DashboardView
  /** Which repository the page was rendered for, `null` for all of them. */
  activeRepo: string | null
  /** What each tab holds among open pull requests. */
  activeCounts: ViewCounts
  now: number
  /** First run: nothing has ever been analysed, so the empty state is the
      install instructions rather than "nothing interesting here". */
  firstRun?: boolean
  tier?: UserTier
  initialPeriod?: HotSpotPeriod
}

export function TriageView({
  repos,
  active,
  hotSpots,
  hotSpotSessions,
  system,
  switcherItems,
  view,
  activeRepo,
  activeCounts,
  now,
  firstRun = false,
  tier = "free",
  initialPeriod = "6h",
}: TriageViewProps) {
  const router = useRouter()
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [period, setPeriod] = useState<HotSpotPeriod>(initialPeriod)
  const [fetchedSpots, setFetchedSpots] = useState<{
    period: HotSpotPeriod
    items: HotSpot[]
    sessions: number
  } | null>(null)
  const [loadingSpots, setLoadingSpots] = useState(false)

  const spots =
    fetchedSpots && fetchedSpots.period === period ? fetchedSpots.items : hotSpots
  const spotSessions =
    fetchedSpots && fetchedSpots.period === period
      ? fetchedSpots.sessions
      : hotSpotSessions

  const handleSelectPeriod = async (newPeriod: HotSpotPeriod) => {
    if (newPeriod === period) return
    setPeriod(newPeriod)
    setLoadingSpots(true)
    try {
      const response = await fetch(`/api/v1/hotspots?window=${newPeriod}`)
      if (response.ok) {
        const data = (await response.json()) as {
          items: HotSpot[]
          sessions: number
        }
        setFetchedSpots({
          period: newPeriod,
          items: data.items,
          sessions: data.sessions,
        })
      }
    } finally {
      setLoadingSpots(false)
    }
  }

  return (
    <div className="flex min-h-full">
      <div className="min-w-0 flex-1 px-8 py-6">
        <div className="flex max-w-260 flex-col gap-4">
          <div className="relative">
            <PageHeader
              repos={repos}
              activeRepo={activeRepo}
              onSelectRepo={(repo) => router.push(dashboardHref({ view, repo }))}
              // Above the list rather than inside it: the tab decides what the
              // list is a list of.
              tabs={
                firstRun ? null : (
                  <ViewTabs
                    view={view}
                    counts={activeCounts}
                    repo={activeRepo}
                  />
                )
              }
            />
            <PRSwitcher
              items={switcherItems}
              now={now}
              open={switcherOpen}
              onOpenChange={setSwitcherOpen}
            />
          </div>

          <section className="flex flex-col gap-3">
            {active.length === 0 ? (
              <EmptyActive
                firstRun={firstRun}
                view={view}
                repo={activeRepo}
                clean={activeCounts.clean}
              />
            ) : (
              <div className="flex flex-col gap-3">
                {active.map((pr) => (
                  <WidePRCard key={pr.id} {...pr} now={now} />
                ))}
              </div>
            )}
          </section>

        </div>
      </div>

      <aside className="sticky top-0 flex h-fit w-[var(--layout-aside)] shrink-0 flex-col gap-6 self-start border-l border-border-default bg-canvas px-5 py-6">
        <HotSpots
          items={spots}
          sessions={spotSessions}
          tier={tier}
          period={period}
          onSelectPeriod={handleSelectPeriod}
          loading={loadingSpots}
        />
        <SystemStatus {...system} />
      </aside>
    </div>
  )
}

/**
 * HOMEPAGE_SPEC §3. The headline is the product's own position rather than a
 * count: silence on a clean pull request is the answer, not a missing one, so
 * an empty board should not read as something having failed to load. What
 * differs between a fresh account and a quiet one is only what to do next — and
 * now that the board is one tab of two, what the other tab is holding.
 */
function EmptyActive({
  firstRun,
  view,
  repo,
  clean,
}: {
  firstRun: boolean
  view: DashboardView
  repo: string | null
  clean: number
}) {
  // The point of the split: an empty flagged tab is a result, not a broken
  // screen, and the reader should be able to see what it is hiding.
  if (view === "work" && clean > 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-md border border-border-subtle px-8 py-6 text-center">
        <p className="text-body text-fg">Nothing interesting here for now</p>
        <p className="text-meta text-fg-muted">
          {clean} {clean === 1 ? "pull request" : "pull requests"} came back
          clean ·{" "}
          <Link
            href={dashboardHref({ view: "clean", repo })}
            className="text-fg underline"
          >
            View clean
          </Link>
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-border-subtle px-8 py-6 text-center">
      <p className="text-body text-fg">
        {view === "clean"
          ? "No clean pull requests"
          : "Nothing interesting here for now"}
      </p>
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
