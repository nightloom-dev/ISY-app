"use client"

import { cn } from "@/lib/utils"
import {
  SEVERITY_CLASS,
  SEVERITY_ICON,
  SEVERITY_LABEL,
  type Severity,
} from "@/lib/isy"

export interface FilterToggleProps {
  severity: Severity
  count: number
  active: boolean
  onToggle: () => void
}

/** COMPONENTS §F — hides InsightCards of one severity; plain nodes are untouched. */
export function FilterToggle({
  severity,
  count,
  active,
  onToggle,
}: FilterToggleProps) {
  const Icon = SEVERITY_ICON[severity]
  const sev = SEVERITY_CLASS[severity]
  const live = count > 0
  const on = active && live

  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={!live}
      aria-pressed={active}
      className={cn(
        "group/filter flex h-7 w-full items-center gap-2 rounded-sm border px-2.5",
        "transition-[background-color,border-color,opacity] duration-fast ease-isy",
        "disabled:cursor-not-allowed disabled:opacity-40",
        on
          ? cn(sev.bg, sev.border)
          : cn(
              "border-border-subtle",
              live && "hover:border-border-default hover:bg-hover"
            )
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          "size-3 shrink-0 transition-[color] duration-fast ease-isy",
          on
            ? sev.fg
            : cn("text-fg-faint", live && "group-hover/filter:text-fg-muted")
        )}
      />
      <span
        className={cn(
          "text-body transition-[color] duration-fast ease-isy",
          on
            ? "text-fg-strong"
            : cn("text-fg-muted", live && "group-hover/filter:text-fg")
        )}
      >
        {SEVERITY_LABEL[severity]}
      </span>
      <span className="flex-1" />
      <span
        className={cn(
          "tabular font-mono text-meta transition-[color] duration-fast ease-isy",
          on
            ? sev.fg
            : cn("text-fg-muted", live && "group-hover/filter:text-fg")
        )}
      >
        {count}
      </span>
    </button>
  )
}
