"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { ChevronDown, ChevronUp, X } from "lucide-react"

import { cn, scrollWithin } from "@/lib/utils"
import type { Severity, TranscriptMessageData } from "@/lib/isy"
import { TranscriptMessage } from "@/components/transcript-message"
import { ScrollArea } from "@/components/ui/scroll-area"

export interface DrawerProps {
  open: boolean
  anchorId: string | null
  /**
   * The message the drawer was opened on when no insight anchors it - the feed
   * row that was clicked. It clips and scrolls exactly like an anchor; what it
   * does not do is wear the anchor's severity ring.
   */
  focusId?: string | null
  messages: TranscriptMessageData[]
  /** Where the transcript is: on its way, or not coming. */
  status?: "pending" | "failed"
  onClose: () => void
  sessionId: string
  /** The clicked session's `ReportSession.index`: only its steps are shown. */
  session?: number
  /** Severity of the insight the drawer was opened from, if any. */
  anchorSeverity?: Severity
}

/**
 * How much of the session sits around an anchored message. Counted in messages,
 * not in tool calls: assistant prose sits between the calls, so these are worth
 * retuning against real sessions rather than reading as "six steps".
 */
const BEFORE = 6
const AFTER = 3

/** Placeholder rows, uneven so they read as text rather than as a table. */
const SKELETON = ["62%", "88%", "45%", "74%", "91%", "38%", "80%", "56%"]

/**
 * COMPONENTS §G - the evidence. Push, never overlay: it widens the layout and
 * the SummaryPanel collapses in the same --duration-base beat.
 */
export function Drawer({
  open,
  anchorId,
  focusId,
  messages,
  status,
  onClose,
  sessionId,
  session,
  anchorSeverity,
}: DrawerProps) {
  const bodyRef = useRef<HTMLDivElement>(null)
  /** The anchor whose window the reader opened up. Moving on re-clips by itself. */
  const [expanded, setExpanded] = useState<string | null>(null)

  // The drawer answers one question - the note, or the row that was clicked -
  // and the whole session behind it buries the answer. Committing thousands of
  // messages to open one of them also blocks the thread for as long as it takes
  // to build them, which is the freeze the reader feels on the click.
  const focus = anchorId ?? focusId ?? null
  // One session's steps: the list runs on into the next session, and a resumed
  // session repeats its parent's ids, so the first match can be the wrong one.
  const own =
    session === undefined ? messages : messages.filter((m) => m.session === undefined || m.session === session)
  const at = focus ? own.findIndex((m) => m.id === focus) : -1
  const clip = at !== -1 && expanded !== focus
  // A shut drawer renders nothing. `inert` hides the panel from the reader, not
  // from the browser: every message in it was still marked up, shipped inside
  // the page and hydrated, and a long report carries thousands of them.
  const shown = !open
    ? []
    : clip
      ? own.slice(Math.max(0, at - BEFORE), at + AFTER + 1)
      : own
  // Counted apart: the window around the step leaves steps out on both sides,
  // and the ones after it are not "earlier".
  const earlier = clip ? Math.max(0, at - BEFORE) : 0
  const later = clip ? Math.max(0, own.length - (at + AFTER + 1)) : 0

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onClose])

  // Jump to the anchor without animation, as specified. Before the paint, or
  // the reader sees the top of the transcript for a frame and then a jerk -
  // `messages` is in the dependencies because they arrive after the first open,
  // and until they do there is nothing to scroll to.
  //
  // Scoped to the scroll port rather than left to `scrollIntoView`, which moves
  // every scrollable ancestor as well: on the report page there are none, and on
  // the landing's hero replica the ancestor is the page itself.
  useLayoutEffect(() => {
    if (!open || !focus) return
    const el = bodyRef.current?.querySelector(`[data-message-id="${focus}"]`)
    if (!el) return
    const port = el.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')
    if (port) scrollWithin(el, port)
    else el.scrollIntoView({ block: "start", behavior: "auto" })
  }, [open, focus, messages])

  return (
    <aside
      aria-label="Transcript"
      aria-hidden={!open}
      inert={!open || undefined}
      className={cn(
        "relative z-[var(--z-drawer)] shrink-0 overflow-hidden bg-drawer",
        "transition-[width] duration-base ease-isy",
        open
          ? "w-[var(--layout-drawer)] border-l border-border-default shadow-float"
          : "w-0",
        // A phone has no width to push: the drawer covers the screen instead.
        "max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:transition-none",
        open && "max-md:w-full"
      )}
    >
      {/* Absolute, so the transcript has no say in how tall the drawer is: the
          height comes from the row it stretches in, and everything past it
          scrolls. In flow it did the opposite wherever the row had no height of
          its own - opening a tool call in the landing's hero replica
          (`landing/hero-replica.tsx`) grew the drawer, the drawer grew the row,
          and the frame jumped under the reader. */}
      <div className="absolute inset-y-0 left-0 flex w-[var(--layout-drawer)] flex-col max-md:w-full">
        <header className="sticky top-0 z-[var(--z-sticky)] flex h-10 shrink-0 items-center gap-1 border-b border-border-subtle bg-drawer px-3">
          <span className="eyebrow shrink-0 text-fg-muted">Transcript ·</span>
          {/* `min-w-0 truncate` rather than nothing: at 520px the id fits on
              one line, but the drawer is also rendered at landing widths
              (`landing/hero-replica.tsx` re-scales `--layout-drawer`), and a
              wrapped uuid pushes the header off its own 40px band. */}
          <span className="min-w-0 truncate font-mono text-meta text-fg-muted">
            {sessionId}
          </span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transcript"
            className="cursor-pointer text-fg-muted transition-[color] duration-fast ease-isy hover:text-fg-strong"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </header>

        <ScrollArea className="min-h-0 flex-1">
          <div ref={bodyRef} className="p-3">
            {/* Same words as the PR comment's trail (`report.ts:trail`): the
                clipped head is one idea and it should read the same in both. */}
            {earlier > 0 && (
              <button
                type="button"
                onClick={() => setExpanded(focus)}
                className="mb-3 flex w-fit cursor-pointer items-center gap-1.5 rounded-sm bg-raised px-2 py-1 transition-[background-color] duration-fast ease-isy hover:bg-hover"
              >
                <ChevronUp aria-hidden className="size-2.75 shrink-0 text-fg-muted" />
                <span className="tabular font-mono text-meta text-fg-muted">
                  {earlier} earlier {earlier === 1 ? "step" : "steps"}
                </span>
              </button>
            )}
            {open && shown.length === 0 && status === "pending" && (
              // Late on purpose (`--animate-fade-in-late`): a transcript that
              // arrives in under 150 ms should not flash a skeleton on its way.
              <div className="flex animate-fade-in-late flex-col gap-3" aria-hidden>
                {SKELETON.map((width, n) => (
                  <div key={n} className="skeleton-line" style={{ width }} />
                ))}
              </div>
            )}
            {open && shown.length === 0 && status === "failed" && (
              <p className="font-mono text-meta text-fg-muted">
                Transcript unavailable.
              </p>
            )}
            {shown.map((m) => (
              <div key={m.id} data-message-id={m.id}>
                <TranscriptMessage
                  role={m.role}
                  content={m.content}
                  lines={m.lines}
                  toolName={m.toolName}
                  diff={m.diff}
                  command={m.command}
                  failed={m.failed}
                  code={m.code}
                  defaultOpen={m.defaultOpen}
                  isAnchor={m.id === anchorId}
                  anchorSeverity={anchorSeverity}
                />
              </div>
            ))}
            {later > 0 && (
              <button
                type="button"
                onClick={() => setExpanded(focus)}
                className="mt-3 flex w-fit cursor-pointer items-center gap-1.5 rounded-sm bg-raised px-2 py-1 transition-[background-color] duration-fast ease-isy hover:bg-hover"
              >
                <ChevronDown aria-hidden className="size-2.75 shrink-0 text-fg-muted" />
                <span className="tabular font-mono text-meta text-fg-muted">
                  {later} later {later === 1 ? "step" : "steps"}
                </span>
              </button>
            )}
          </div>
        </ScrollArea>
      </div>
    </aside>
  )
}
