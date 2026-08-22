"use client"

import { useEffect, useRef } from "react"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"
import type { Severity, TranscriptMessageData } from "@/lib/isy"
import { TranscriptMessage } from "@/components/transcript-message"
import { ScrollArea } from "@/components/ui/scroll-area"

export interface DrawerProps {
  open: boolean
  anchorId: string | null
  messages: TranscriptMessageData[]
  onClose: () => void
  sessionId: string
  /** Severity of the insight the drawer was opened from, if any. */
  anchorSeverity?: Severity
}

/**
 * COMPONENTS §G — the evidence. Push, never overlay: it widens the layout and
 * the SummaryPanel collapses in the same --duration-base beat.
 */
export function Drawer({
  open,
  anchorId,
  messages,
  onClose,
  sessionId,
  anchorSeverity,
}: DrawerProps) {
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onClose])

  // Jump to the anchor without animation, as specified.
  useEffect(() => {
    if (!open || !anchorId) return
    const el = bodyRef.current?.querySelector(`[data-message-id="${anchorId}"]`)
    el?.scrollIntoView({ block: "start", behavior: "auto" })
  }, [open, anchorId])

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
            {messages.map((m) => (
              <div key={m.id} data-message-id={m.id}>
                <TranscriptMessage
                  role={m.role}
                  content={m.content}
                  lines={m.lines}
                  toolName={m.toolName}
                  diff={m.diff}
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
