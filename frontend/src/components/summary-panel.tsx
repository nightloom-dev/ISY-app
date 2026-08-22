"use client"

import { ExternalLink } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  SEVERITY_CLASS,
  SEVERITY_ICON,
  SEVERITY_LABEL,
  SEVERITY_ORDER,
  type Severity,
} from "@/lib/isy"
import { FilterToggle } from "@/components/filter-toggle"
import { FrictionIndex, type FrictionIndexProps } from "@/components/friction-index"
import { Separator } from "@/components/ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export interface SummaryPanelProps {
  pr: { title: string; repo: string; number: number; url: string }
  friction: FrictionIndexProps
  counts: Record<Severity, number>
  activeFilters: Set<Severity>
  onToggleFilter: (s: Severity) => void
  collapsed: boolean
}

/**
 * COMPONENTS §E — the PR passport. When the drawer opens it collapses to a
 * 56px rail (IDE pattern) so the feed keeps enough width to compare against
 * the trace.
 */
export function SummaryPanel({
  pr,
  friction,
  counts,
  activeFilters,
  onToggleFilter,
  collapsed,
}: SummaryPanelProps) {
  return (
    <aside
      aria-label="Pull request summary"
      className={cn(
        "relative shrink-0 overflow-hidden border-r border-border-default bg-panel",
        "transition-[width] duration-base ease-isy",
        collapsed
          ? "w-[var(--layout-rail)]"
          : "w-[var(--layout-sidebar)]"
      )}
    >
      {/* Expanded body. Fades out over --duration-fast, i.e. before the width
          transition finishes, so the text never squeezes. */}
      <div
        aria-hidden={collapsed}
        inert={collapsed || undefined}
        className={cn(
          "absolute inset-y-0 left-0 flex w-[var(--layout-sidebar)] flex-col gap-4 p-4",
          "transition-opacity duration-fast ease-isy",
          collapsed ? "opacity-0" : "opacity-100"
        )}
      >
        <a
          href={pr.url}
          target="_blank"
          rel="noreferrer"
          className="group/pr flex flex-col gap-1"
        >
          <span className="flex items-center gap-1.5">
            <span className="clamp-1 font-mono text-meta text-fg-muted">
              {pr.repo}
            </span>
            <span className="shrink-0 font-mono text-meta text-fg-muted">
              #{pr.number}
            </span>
            <span className="flex-1" />
            <ExternalLink
              aria-hidden
              className="size-2.75 shrink-0 text-fg-muted transition-[color] duration-fast ease-isy group-hover/pr:text-fg-strong"
            />
          </span>
          <span className="clamp-2 text-body text-fg-strong">{pr.title}</span>
        </a>

        <Separator />

        <FrictionIndex {...friction} />

        <Separator />

        <section className="flex flex-col gap-2">
          <h2 className="eyebrow text-fg-muted">Filters</h2>
          <div className="flex flex-col gap-1">
            {SEVERITY_ORDER.map((s) => (
              <FilterToggle
                key={s}
                severity={s}
                count={counts[s]}
                active={activeFilters.has(s)}
                onToggle={() => onToggleFilter(s)}
              />
            ))}
          </div>
        </section>
      </div>

      {/* Collapsed rail. */}
      <div
        aria-hidden={!collapsed}
        inert={!collapsed || undefined}
        className={cn(
          "absolute inset-y-0 left-0 flex w-[var(--layout-rail)] flex-col items-center gap-4 py-4",
          "transition-opacity duration-fast ease-isy",
          collapsed ? "opacity-100 delay-[var(--duration-fast)]" : "opacity-0"
        )}
      >
        {SEVERITY_ORDER.map((s) => (
          <RailFilter
            key={s}
            severity={s}
            count={counts[s]}
            active={activeFilters.has(s)}
            onToggle={() => onToggleFilter(s)}
          />
        ))}
      </div>
    </aside>
  )
}

function RailFilter({
  severity,
  count,
  active,
  onToggle,
}: {
  severity: Severity
  count: number
  active: boolean
  onToggle: () => void
}) {
  const Icon = SEVERITY_ICON[severity]
  const sev = SEVERITY_CLASS[severity]
  const live = count > 0
  const on = active && live

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={onToggle}
            disabled={!live}
            aria-pressed={active}
          />
        }
        className={cn(
          "flex flex-col items-center gap-1 rounded-sm px-1 py-1",
          "transition-[background-color,opacity] duration-fast ease-isy",
          "disabled:cursor-not-allowed disabled:opacity-40",
          live && "hover:bg-hover active:bg-active"
        )}
      >
        <Icon
          aria-hidden
          className={cn("size-3.5", on ? sev.fg : "text-fg-faint")}
        />
        <span
          className={cn(
            "tabular font-mono text-meta",
            on ? sev.fg : "text-fg-muted"
          )}
        >
          {count}
        </span>
      </TooltipTrigger>
      <TooltipContent side="right">{SEVERITY_LABEL[severity]}</TooltipContent>
    </Tooltip>
  )
}
