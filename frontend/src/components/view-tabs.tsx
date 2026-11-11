import Link from "next/link"

import { cn } from "@/lib/utils"
import { dashboardHref } from "@/lib/routes"
import type { DashboardView, ViewCounts } from "@/lib/isy"

const LABEL: Record<DashboardView, string> = {
  work: "Flagged",
  clean: "Clean",
}

/**
 * The one control above both zones: it decides whether the screen shows the
 * pull requests ISY had something to say about, or the quiet ones.
 *
 * Two flat rows rather than a filled segmented tray, because the tray was the
 * only piece of material on the screen: cards, `RepoSelect`, `FilterToggle`
 * and `SettingsNav` are all hairline-and-fill, and a raised capsule with an
 * inner shadow next to the title read as a widget pasted in from elsewhere.
 * The active fill is the same `bg-selected` those controls use, so the strip
 * still reads as a control rather than a heading that happens to be clickable.
 *
 * Links rather than buttons, because the tab lives in the URL. A `useState`
 * would not survive the 30-second `AutoRefresh`, could not be sent to a
 * colleague, and would leave the archive's paging (`?view=`, server-side)
 * disagreeing with what is on screen.
 */
export function ViewTabs({
  view,
  counts,
  repo,
}: {
  view: DashboardView
  counts: ViewCounts
  /** Carried through the switch: changing tab must not widen the scope back. */
  repo: string | null
}) {
  return (
    <nav className="flex items-center gap-1">
      {(["work", "clean"] as const).map((tab) => (
        <Tab
          key={tab}
          tab={tab}
          view={view}
          count={counts[tab]}
          repo={repo}
        />
      ))}
    </nav>
  )
}

function Tab({
  tab,
  view,
  count,
  repo,
}: {
  tab: DashboardView
  view: DashboardView
  count: number
  repo: string | null
}) {
  const active = tab === view
  // An empty tab is still shown, dimmed and inert - the same answer
  // `FilterToggle` gives a severity nobody hit. Hiding it would make the strip
  // change shape between refreshes.
  const dead = count === 0 && !active

  const label = (
    <>
      <span className="text-body">{LABEL[tab]}</span>
      {/* A plain mono figure, the way `SectionLabel`, `RepoSelect` and
          `HotSpots` print counts. The badge was a second count style on a
          screen that already had one. */}
      <span
        className={cn(
          "tabular font-mono text-meta",
          active ? "text-fg-muted" : "text-fg-faint"
        )}
      >
        {count}
      </span>
    </>
  )

  // h-7 to sit on the same baseline as `RepoSelect` across the title row.
  const shape = cn(
    "flex h-7 items-center gap-1.5 rounded-sm px-2.5",
    "transition-[color,background-color] duration-fast ease-isy",
    active ? "bg-selected text-fg-strong" : "text-fg-muted"
  )

  if (dead) {
    return (
      <span aria-disabled className={cn(shape, "opacity-40")}>
        {label}
      </span>
    )
  }

  return (
    <Link
      href={dashboardHref({ view: tab, repo })}
      scroll={false}
      aria-current={active ? "page" : undefined}
      className={cn(shape, !active && "hover:bg-hover hover:text-fg")}
    >
      {label}
    </Link>
  )
}
