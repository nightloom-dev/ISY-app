import { cn } from "@/lib/utils"
import { SEVERITY_LABEL, type Severity } from "@/lib/isy"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export interface HotSpotsProps {
  window: "week"
  items: { path: string; failures: number; dominant: Severity }[]
  sessions: number
}

const BAR: Record<Severity, string> = {
  critical:
    "bg-critical-bg group-hover/spot:bg-[color-mix(in_srgb,var(--color-critical)_11%,transparent)]",
  friction:
    "bg-friction-bg group-hover/spot:bg-[color-mix(in_srgb,var(--color-friction)_11%,transparent)]",
  assumption:
    "bg-assumption-bg group-hover/spot:bg-[color-mix(in_srgb,var(--color-assumption)_12%,transparent)]",
}

const COUNT: Record<Severity, string> = {
  critical: "text-critical",
  friction: "text-friction",
  assumption: "text-assumption",
}

const MAX_ROWS = 6

/** HOMEPAGE_SPEC §2.E — analytical, not navigational: the rows do not click. */
export function HotSpots({ items, sessions }: HotSpotsProps) {
  const rows = items.slice(0, MAX_ROWS)
  const max = Math.max(1, ...rows.map((r) => r.failures))

  return (
    <section className="flex flex-col gap-3">
      <header className="flex items-center justify-between">
        <h2 className="eyebrow text-fg-muted">Hot spots</h2>
        <span className="text-meta text-fg-faint">7d</span>
      </header>

      {rows.length === 0 ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-body text-fg-muted">Not enough data yet.</p>
          <p className="text-meta text-fg-faint">
            Hot spots appear after a few analyzed sessions.
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-col">
            {rows.map((row) => (
              <Tooltip key={row.path}>
                <TooltipTrigger
                  render={<div tabIndex={0} />}
                  className="group/spot relative flex h-8 items-center gap-2 overflow-hidden rounded-sm px-2"
                >
                  <span
                    aria-hidden
                    style={{ width: `${(row.failures / max) * 100}%` }}
                    className={cn(
                      "absolute inset-y-0 left-0 rounded-sm transition-[background-color] duration-fast ease-isy",
                      BAR[row.dominant]
                    )}
                  />
                  {/* Trimmed from the left: the file matters, the directory does not. */}
                  <span
                    dir="rtl"
                    className="clamp-1 relative min-w-0 flex-1 text-left font-mono text-code text-fg transition-[color] duration-fast ease-isy group-hover/spot:text-fg-strong"
                  >
                    {row.path}
                  </span>
                  <span
                    className={cn(
                      "tabular relative w-8 shrink-0 text-right font-mono text-code",
                      COUNT[row.dominant]
                    )}
                  >
                    {row.failures}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="left">
                  {row.path} · {row.failures} ×{" "}
                  {SEVERITY_LABEL[row.dominant].toLowerCase()}
                </TooltipContent>
              </Tooltip>
            ))}
          </div>

          <p className="text-meta text-fg-faint">
            Based on {sessions} {sessions === 1 ? "session" : "sessions"} this
            week.
          </p>
        </>
      )}
    </section>
  )
}
