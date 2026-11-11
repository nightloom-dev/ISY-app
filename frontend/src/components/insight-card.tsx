"use client"

import { cn } from "@/lib/utils"
import { relTime } from "@/lib/format"
import { SEVERITY_CLASS, SEVERITY_ICON, type Severity } from "@/lib/isy"
import { InlineMd } from "@/components/markdown"
import { useAbsoluteTime } from "@/components/session-context"

export interface InsightCardProps {
  /** Marks the row in the DOM, so the findings list can scroll to it. */
  id: string
  t: number
  severity: Severity
  body: string
  onOpenTrace: () => void
  selected: boolean
}

/**
 * COMPONENTS §C - the reason the product exists. It sits on the timeline like a
 * node: time in the left gutter, severity icon on the rail, and inside the
 * bordered body only the label and the summary. The body starts at the content
 * column, so its text lines up with the node labels above it.
 */
export function InsightCard({
  id,
  t,
  severity,
  body,
  onOpenTrace,
  selected,
}: InsightCardProps) {
  const Icon = SEVERITY_ICON[severity]
  const sev = SEVERITY_CLASS[severity]
  const absolute = useAbsoluteTime(t)

  return (
    <button
      type="button"
      data-insight-id={id}
      onClick={onOpenTrace}
      aria-pressed={selected}
      className="group/insight flex w-full cursor-pointer items-start text-left"
    >
      {/* 20px = the body's 12px outer margin + its 8px of border and padding,
          so both land on the eyebrow's line box, not on the card's centre. */}
      <span className="flex w-[var(--layout-gutter-time)] shrink-0 justify-end pt-5">
        <time
          title={absolute ?? undefined}
          className="tabular font-mono text-meta text-fg-muted"
        >
          {relTime(t)}
        </time>
      </span>

      <span className="relative flex w-[var(--layout-gutter-rail)] shrink-0 justify-center self-stretch pt-5">
        <span
          aria-hidden
          className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-rail-line"
        />
        <span className="relative flex size-4 items-center justify-center bg-canvas">
          <Icon aria-hidden className={cn("size-3.5 shrink-0", sev.fg)} />
        </span>
      </span>

      <span
        className={cn(
          // 7px + the 1px border = the nodes' pl-2, so the summary sits in the
          // same column as the labels above and the eyebrow on the time's line.
          "my-3 flex min-w-0 flex-1 flex-col gap-2 rounded-md border p-[7px]",
          "transition-[background-color,border-color] duration-fast ease-isy",
          sev.bg,
          selected ? sev.selectedBorder : cn(sev.border, sev.hoverBorder, sev.hoverBg)
        )}
      >
        <span className={cn("eyebrow", sev.fg)}>{severity}</span>
        <span className="clamp-4 text-body text-fg-strong">
          <InlineMd text={body} />
        </span>
      </span>
    </button>
  )
}
