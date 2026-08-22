"use client"

import { cn } from "@/lib/utils"
import { relTime } from "@/lib/format"
import { SEVERITY_CLASS, SEVERITY_ICON, type Severity } from "@/lib/isy"
import { useAbsoluteTime } from "@/components/session-context"

export interface InsightCardProps {
  t: number
  severity: Severity
  body: string
  onOpenTrace: () => void
  selected: boolean
}

/**
 * COMPONENTS §C — the reason the product exists. It interrupts the timeline:
 * the feed draws no rail behind it and it spans the whole content column.
 */
export function InsightCard({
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
      onClick={onOpenTrace}
      aria-pressed={selected}
      className={cn(
        "group/insight relative block w-full cursor-pointer overflow-hidden rounded-md border text-left",
        "transition-[background-color,border-color] duration-fast ease-isy",
        sev.bg,
        selected ? sev.selectedBorder : cn(sev.border, sev.hoverBorder, sev.hoverBg)
      )}
    >
      <span
        aria-hidden
        className={cn("absolute inset-y-0 left-0 w-0.5", sev.line)}
      />

      <span className="flex flex-col gap-2 px-4 py-3">
        <span className="flex items-center gap-1.5">
          <Icon aria-hidden className={cn("size-3.5 shrink-0", sev.fg)} />
          <span className={cn("eyebrow", sev.fg)}>{severity}</span>
          <span className="flex-1" />
          <time
            title={absolute ?? undefined}
            className="tabular font-mono text-meta text-fg-muted"
          >
            {relTime(t)}
          </time>
        </span>

        <span className="clamp-4 text-body text-fg-strong">{body}</span>

        <span
          className={cn(
            "text-code text-fg-muted transition-[color] duration-fast ease-isy",
            "group-hover/insight:text-fg-strong group-hover/insight:underline"
          )}
        >
          View in console →
        </span>
      </span>
    </button>
  )
}
