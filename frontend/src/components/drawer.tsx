"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronUp, X } from "lucide-react"

import { cn } from "@/lib/utils"
import type { Severity, TranscriptMessageData } from "@/lib/isy"
import { TranscriptMessage } from "@/components/transcript-message"
import { ScrollArea } from "@/components/ui/scroll-area"

export interface DrawerProps {
  open: boolean
  anchorId: string | null
  messages: TranscriptMessageData[]
  /** Why there are no messages yet — fetching, or the fetch failed. */
  notice?: string
  onClose: () => void
  sessionId: string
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

/**
 * COMPONENTS §G — the evidence. Push, never overlay: it widens the layout and
 * the SummaryPanel collapses in the same --duration-base beat.
 */
export function Drawer({
  open,
  anchorId,
  messages,
  notice,
  onClose,
  sessionId,
  anchorSeverity,
}: DrawerProps) {
  const bodyRef = useRef<HTMLDivElement>(null)
  /** The anchor whose window the reader opened up. Moving on re-clips by itself. */
  const [expanded, setExpanded] = useState<string | null>(null)

  // Opened from an insight, the drawer answers one question, and the whole
  // session behind it buries the answer. Opened from a feed node there is no
  // question yet, so the transcript stays whole.
  const at = anchorId ? messages.findIndex((m) => m.id === anchorId) : -1
  const clip = at !== -1 && expanded !== anchorId
  // A shut drawer renders nothing. `inert` hides the panel from the reader, not
  // from the browser: every message in it was still marked up, shipped inside
  // the page and hydrated, and a long report carries thousands of them.
  const shown = !open
    ? []
    : clip
      ? messages.slice(Math.max(0, at - BEFORE), at + AFTER + 1)
      : messages
  const omitted = open ? messages.length - shown.length : 0

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onClose])

  // Jump to the anchor without animation, as specified. `messages` is in the
  // dependencies because they arrive after the drawer opens: on the very first
  // open there is nothing to scroll to yet.
  useEffect(() => {
    if (!open || !anchorId) return
    const el = bodyRef.current?.querySelector(`[data-message-id="${anchorId}"]`)
    el?.scrollIntoView({ block: "start", behavior: "auto" })
  }, [open, anchorId, messages])

  return (
    <aside
      aria-label="Transcript"
      aria-hidden={!open}
      inert={!open || undefined}
      className={cn(
        "z-[var(--z-drawer)] shrink-0 overflow-hidden bg-drawer",
        "transition-[width] duration-base ease-isy",
        open
          ? "w-[var(--layout-drawer)] border-l border-border-default shadow-float"
          : "w-0"
      )}
    >
      <div className="flex h-full w-[var(--layout-drawer)] flex-col">
        <header className="sticky top-0 z-[var(--z-sticky)] flex h-10 shrink-0 items-center gap-1 border-b border-border-subtle bg-drawer px-3">
          <span className="eyebrow text-fg-muted">Transcript ·</span>
          <span className="font-mono text-meta text-fg-muted">{sessionId}</span>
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
            {clip && omitted > 0 && (
              <button
                type="button"
                onClick={() => setExpanded(anchorId)}
                className="mb-3 flex w-fit cursor-pointer items-center gap-1.5 rounded-sm bg-raised px-2 py-1 transition-[background-color] duration-fast ease-isy hover:bg-hover"
              >
                <ChevronUp aria-hidden className="size-2.75 shrink-0 text-fg-muted" />
                <span className="tabular font-mono text-meta text-fg-muted">
                  {omitted} earlier {omitted === 1 ? "step" : "steps"}
                </span>
              </button>
            )}
            {open && shown.length === 0 && notice && (
              <p className="font-mono text-meta text-fg-muted">{notice}</p>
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
          </div>
        </ScrollArea>
      </div>
    </aside>
  )
}
