"use client"

import { useState } from "react"
import Link from "next/link"

import { cn } from "@/lib/utils"
import { compactDuration } from "@/lib/format"
import { THRESHOLD_CLASS, thresholdOf, type PRState } from "@/lib/isy"
import { Button } from "@/components/ui/button"
import { PRStateMark } from "@/components/pr-state-mark"

export interface LogbookRowProps {
  date: string
  repo: string
  number: number
  title: string
  state: PRState
  score: number
  durationSec: number
  insightCount: number
  href: string
}

/** HOMEPAGE_SPEC §2.D — reads like `git log --oneline`; the archive is background. */
export function LogbookRow({
  date,
  repo,
  number,
  title,
  state,
  score,
  durationSec,
  insightCount,
  href,
}: LogbookRowProps) {
  return (
    <Link
      href={href}
      className={cn(
        "group/row flex h-6.5 items-center gap-4 rounded-sm px-2",
        "transition-[background-color] duration-fast ease-isy hover:bg-hover active:bg-active"
      )}
    >
      <span className="tabular w-23 shrink-0 font-mono text-code text-fg-faint transition-[color] duration-fast ease-isy group-hover/row:text-fg-muted">
        {date}
      </span>
      {/* Owner is dropped: every row in one account repeats it, and the name
          is what tells the rows apart. Full `owner/name` stays in the tooltip. */}
      <span
        title={repo}
        className="clamp-1 w-24 shrink-0 font-mono text-code text-fg-muted transition-[color] duration-fast ease-isy group-hover/row:text-fg"
      >
        {repo.slice(repo.indexOf("/") + 1)}
      </span>
      <span className="tabular w-14 shrink-0 font-mono text-code text-fg-faint transition-[color] duration-fast ease-isy group-hover/row:text-fg-muted">
        #{number}
      </span>
      {/* A fixed slot, empty for open pull requests: the columns have to line
          up down the log whether or not a row carries a mark. */}
      <span className="flex w-3.5 shrink-0 justify-center">
        <PRStateMark state={state} />
      </span>
      {/* Fixed, not `flex-1`: a stretching title column parks the three metrics
          at the far edge and opens a dead gap on every short title. */}
      <span className="clamp-1 w-115 min-w-0 font-mono text-code text-fg-muted transition-[color] duration-fast ease-isy group-hover/row:text-fg">
        {title}
      </span>
      <span
        className={cn(
          "tabular w-11 shrink-0 text-right font-mono text-code",
          THRESHOLD_CLASS[thresholdOf(score)].fg
        )}
      >
        {score}
      </span>
      <span className="tabular w-16 shrink-0 text-right font-mono text-code text-fg-faint transition-[color] duration-fast ease-isy group-hover/row:text-fg-muted">
        {compactDuration(durationSec)}
      </span>
      <span className="tabular w-20 shrink-0 text-right font-mono text-code text-fg-faint transition-[color] duration-fast ease-isy group-hover/row:text-fg-muted">
        {insightCount}
      </span>
    </Link>
  )
}

/** The columns carry no units or names, so the log needs one line naming them. */
function LogbookHeader() {
  return (
    <div aria-hidden className="flex items-center gap-4 px-2 pb-1 text-fg-faint">
      <span className="eyebrow w-23 shrink-0">Date</span>
      <span className="eyebrow w-24 shrink-0">Repo</span>
      <span className="eyebrow w-14 shrink-0">PR</span>
      {/* The state-mark column stays unlabelled: it is 14px wide and the marks
          carry their own tooltips. */}
      <span className="w-3.5 shrink-0" />
      {/* Mirrors the title column exactly: it is the one cell that shrinks
          when the log is narrower than its natural width. */}
      <span className="eyebrow w-115 min-w-0">Title</span>
      <span className="eyebrow w-11 shrink-0 text-right">Score</span>
      <span className="eyebrow w-16 shrink-0 text-right">Time</span>
      <span className="eyebrow w-20 shrink-0 text-right">Insights</span>
    </div>
  )
}

const FIRST_PAGE = 5
const PAGE = 20

export function Logbook({
  rows,
  total,
  canLoadMore = false,
  onLoadMore,
}: {
  rows: (LogbookRowProps & { id: string })[]
  total: number
  /** The archive holds rows this page has not fetched yet. */
  canLoadMore?: boolean
  onLoadMore?: () => void
}) {
  const [shown, setShown] = useState(FIRST_PAGE)
  const visible = rows.slice(0, shown)
  // The footer only appears once there is nothing left anywhere — showing a
  // count while the server still holds rows is what made "100 of 347" a dead end.
  const done = shown >= rows.length && !canLoadMore

  const more = () => {
    setShown((n) => n + PAGE)
    if (shown + PAGE > rows.length && canLoadMore) onLoadMore?.()
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col">
        <LogbookHeader />
        {visible.map((row) => (
          <LogbookRow key={row.id} {...row} />
        ))}
      </div>

      {done ? (
        <p className="tabular text-meta text-fg-faint">
          {visible.length} of {total}
        </p>
      ) : (
        <Button variant="outline" size="row" onClick={more}>
          Load more
        </Button>
      )}
    </div>
  )
}
