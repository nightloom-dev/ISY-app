"use client"

import { useState } from "react"
import Link from "next/link"

import { cn } from "@/lib/utils"
import { compactDuration } from "@/lib/format"
import { THRESHOLD_CLASS, thresholdOf } from "@/lib/isy"
import { Button } from "@/components/ui/button"

export interface LogbookRowProps {
  date: string
  repo: string
  number: number
  title: string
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
      <span className="clamp-1 w-30 shrink-0 font-mono text-code text-fg-muted transition-[color] duration-fast ease-isy group-hover/row:text-fg">
        {repo}
      </span>
      <span className="tabular w-14 shrink-0 font-mono text-code text-fg-faint transition-[color] duration-fast ease-isy group-hover/row:text-fg-muted">
        #{number}
      </span>
      <span className="clamp-1 min-w-0 flex-1 font-mono text-code text-fg-muted transition-[color] duration-fast ease-isy group-hover/row:text-fg">
        {title}
      </span>
      <span
        className={cn(
          "tabular w-8 shrink-0 text-right font-mono text-code",
          THRESHOLD_CLASS[thresholdOf(score)].fg
        )}
      >
        {score}
      </span>
      <span className="tabular w-16 shrink-0 text-right font-mono text-code text-fg-faint transition-[color] duration-fast ease-isy group-hover/row:text-fg-muted">
        {compactDuration(durationSec)}
      </span>
      <span className="tabular w-8 shrink-0 text-right font-mono text-code text-fg-faint transition-[color] duration-fast ease-isy group-hover/row:text-fg-muted">
        {insightCount}
      </span>
    </Link>
  )
}

const FIRST_PAGE = 5
const PAGE = 20

export function Logbook({
  rows,
  total,
}: {
  rows: (LogbookRowProps & { id: string })[]
  total: number
}) {
  const [shown, setShown] = useState(FIRST_PAGE)
  const visible = rows.slice(0, shown)
  const done = shown >= Math.min(total, rows.length)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col">
        {visible.map((row) => (
          <LogbookRow key={row.id} {...row} />
        ))}
      </div>

      {done ? (
        <p className="tabular text-meta text-fg-faint">
          {Math.min(shown, total)} of {total}
        </p>
      ) : (
        <Button
          variant="outline"
          size="row"
          onClick={() => setShown((n) => n + PAGE)}
        >
          Load more
        </Button>
      )}
    </div>
  )
}
