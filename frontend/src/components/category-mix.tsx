"use client"

import { cn } from "@/lib/utils"
import { CATEGORY_LABEL, SEVERITY_LABEL, type CategoryCount, type Severity } from "@/lib/isy"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export interface CategoryMixProps {
  items: CategoryCount[]
  /** The category the log is filtered to, if any. */
  active?: string
  /** Sets the log's category filter; the active row clears it. */
  onSelect: (category: string | undefined) => void
}

const BAR: Record<Severity, string> = {
  critical:
    "bg-critical-bg group-hover/cat:bg-[color-mix(in_srgb,var(--color-critical)_11%,transparent)]",
  friction:
    "bg-friction-bg group-hover/cat:bg-[color-mix(in_srgb,var(--color-friction)_11%,transparent)]",
  assumption:
    "bg-assumption-bg group-hover/cat:bg-[color-mix(in_srgb,var(--color-assumption)_12%,transparent)]",
}

const COUNT: Record<Severity, string> = {
  critical: "text-critical",
  friction: "text-friction",
  assumption: "text-assumption",
}

const MAX_ROWS = 6

/**
 * Which kinds of finding this window produced, most frequent first.
 *
 * A row filters the log to its category - the panel raises the question ("five
 * suppressed errors?") and the log is where it is answered, so the click that
 * connects them is the whole feature. The counts stay put while it is on: they
 * are the window's shape, and a filtered panel would leave one bar at 100 %.
 */
export function CategoryMix({ items, active, onSelect }: CategoryMixProps) {
  const rows = items.slice(0, MAX_ROWS)
  const max = Math.max(1, ...rows.map((row) => row.count))
  const total = items.reduce((sum, row) => sum + row.count, 0)

  return (
    <section className="flex flex-col gap-3">
      <h2 className="eyebrow text-fg-muted">Categories</h2>

      {rows.length === 0 ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-body text-fg-muted">Not enough data yet.</p>
          <p className="text-meta text-fg-faint">
            Categories appear once a run publishes a finding.
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-col">
            {rows.map((row) => (
              <Tooltip key={row.category}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-pressed={row.category === active}
                      onClick={() =>
                        onSelect(row.category === active ? undefined : row.category)
                      }
                    />
                  }
                  className={cn(
                    "group/cat relative flex h-8 w-full cursor-pointer items-center gap-2 overflow-hidden rounded-sm px-2 text-left",
                    row.category === active && "ring-1 ring-border-default ring-inset"
                  )}
                >
                  <span
                    aria-hidden
                    style={{ width: `${(row.count / max) * 100}%` }}
                    className={cn(
                      "absolute inset-y-0 left-0 rounded-sm transition-[background-color] duration-fast ease-isy",
                      BAR[row.dominant]
                    )}
                  />
                  <span className="clamp-1 relative min-w-0 flex-1 text-left text-body text-fg transition-[color] duration-fast ease-isy group-hover/cat:text-fg-strong">
                    {CATEGORY_LABEL[row.category] ?? row.category}
                  </span>
                  <span
                    className={cn(
                      "tabular relative w-8 shrink-0 text-right font-mono text-code",
                      COUNT[row.dominant]
                    )}
                  >
                    {row.count}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="left">
                  {CATEGORY_LABEL[row.category] ?? row.category} · {row.count} ×{" "}
                  {SEVERITY_LABEL[row.dominant].toLowerCase()} ·{" "}
                  {row.category === active ? "click to clear" : "click to filter"}
                </TooltipContent>
              </Tooltip>
            ))}
          </div>

          <p className="text-meta text-fg-faint">
            {total} {total === 1 ? "signal" : "signals"} across {items.length}{" "}
            {items.length === 1 ? "category" : "categories"}.
          </p>
        </>
      )}
    </section>
  )
}
