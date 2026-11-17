import { Hexagon, Pause, Square } from "lucide-react"

import { cn } from "@/lib/utils"
import { duration, relTime, sessionStamp } from "@/lib/format"
import type { AgentKind } from "@/lib/isy"

export interface SessionDividerProps {
  index: number
  startedAt: string
  durationSec: number
  agent: AgentKind
  model?: string
  /** The first section opens the page and needs no air above it. */
  first?: boolean
}

/**
 * Where one session ends and the next begins. Sessions used to be laid end to
 * end on one clock, which read as a single prolonged run even when a day sat
 * between them - the header is what tells the reader that the agent left and
 * came back, and with what.
 */
export function SessionDivider({
  index,
  startedAt,
  durationSec,
  agent,
  model,
  first,
}: SessionDividerProps) {
  return (
    // Sticky, and the air above it is a margin rather than padding: on a
    // five-hour report the header is the only thing saying which session the
    // rows under the pointer belong to, and a 40px band of padding would ride
    // along with it. Sections are siblings in one column, so the next header
    // pushes this one out on its way in.
    <div
      className={cn(
        // Padding stays symmetric: the hairline behind the row is placed at
        // 50% of this box, so uneven padding would leave it off the text.
        "sticky top-0 z-[var(--z-sticky)] flex items-center gap-2 bg-canvas py-2",
        first ? "mt-0" : "mt-8"
      )}
    >
      <span
        aria-hidden
        className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border-default"
      />

      <span className="relative flex items-center gap-2 bg-canvas pr-2">
        <span className="eyebrow shrink-0 rounded-sm bg-raised px-1.5 py-0.5 text-fg-strong uppercase">
          Session {index}
        </span>
        <time className="tabular font-mono text-meta text-fg-muted">
          {sessionStamp(startedAt)} UTC
        </time>
        <Hexagon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0",
            agent === "unknown" ? "text-fg-faint" : "text-fg-muted"
          )}
        />
        <span
          className={cn(
            "shrink-0 font-mono text-meta",
            agent === "unknown" ? "text-fg-faint" : "text-fg-muted"
          )}
        >
          {model ?? (agent === "unknown" ? "unknown agent" : agent)}
        </span>
      </span>

      <span className="flex-1" />

      <span className="tabular relative bg-canvas pl-2 font-mono text-meta text-fg-muted">
        {duration(durationSec)}
      </span>
    </div>
  )
}

/**
 * The closing row of a section, in the feed's own three-column layout so the
 * time column and the rail keep running to the bottom of the session.
 */
export function SessionEndMark({ t }: { t: number }) {
  return (
    <div className="flex min-h-7 items-center">
      <div className="flex w-[var(--layout-gutter-time)] shrink-0 items-center justify-end">
        <time className="tabular font-mono text-meta text-fg-muted">{relTime(t)}</time>
      </div>

      <div className="relative flex w-[var(--layout-gutter-rail)] shrink-0 items-center justify-center self-stretch">
        {/* The rail stops here: nothing below this row belongs to this session. */}
        <span
          aria-hidden
          className="absolute top-0 bottom-1/2 left-1/2 w-px -translate-x-1/2 bg-rail-line"
        />
        <Square
          aria-hidden
          className="relative size-2.5 fill-current bg-canvas text-fg-faint"
        />
      </div>

      <span className="pl-2 font-mono text-meta text-fg-muted">Session ended</span>
    </div>
  )
}

/**
 * A silence the section's clock does not count.
 *
 * One session can run for days - three commits with a night between them is
 * still one upload - and the rows on either side of a night are not eight hours
 * of work. The clock skips the gap, so this row is what says the gap happened:
 * the rail goes dashed, since nothing was holding it up.
 *
 * Laid out as a feed row rather than as a badge: the icon sits on the rail with
 * every other icon and the text starts where every other label starts, so a
 * pause reads as part of the timeline instead of a sticker on top of it. When
 * the silence crossed a day the date it resumed on waits under the pointer -
 * coming back the next morning is a different thing from a coffee break, but
 * not a thing worth a permanent second column.
 */
export function PauseMark({
  gapSec,
  resumedAt,
  dayBreak,
}: {
  gapSec: number
  resumedAt: string
  dayBreak?: boolean
}) {
  return (
    <div className="group/pause flex min-h-10 items-center">
      <div className="w-[var(--layout-gutter-time)] shrink-0" />

      <div className="relative flex w-[var(--layout-gutter-rail)] shrink-0 items-center justify-center self-stretch">
        <span
          aria-hidden
          className="absolute inset-y-0 left-1/2 -translate-x-1/2 border-l border-dashed border-rail-line"
        />
        <span className="relative flex size-4 items-center justify-center bg-canvas">
          <Pause aria-hidden className="size-3 text-fg-faint" />
        </span>
      </div>

      <div className="flex min-w-0 flex-1 items-center gap-2 pl-2">
        <span className="tabular shrink-0 font-mono text-meta text-fg-muted">
          {duration(gapSec)} inactive
        </span>
        {dayBreak ? (
          <span className="truncate font-mono text-meta text-fg-faint opacity-0 transition-opacity duration-fast ease-isy group-hover/pause:opacity-100">
            resumed {sessionStamp(resumedAt)} UTC
          </span>
        ) : null}
      </div>
    </div>
  )
}
