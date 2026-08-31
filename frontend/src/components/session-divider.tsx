import { Hexagon, Square } from "lucide-react"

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
 * between them — the header is what tells the reader that the agent left and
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
    <div className={cn("relative flex items-center gap-2 pb-3", first ? "pt-1" : "pt-10")}>
      <span
        aria-hidden
        className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border-default"
      />

      <span className="relative flex items-center gap-2 bg-canvas pr-2">
        <span className="eyebrow rounded-sm bg-raised px-1.5 py-0.5 text-fg-strong uppercase">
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
