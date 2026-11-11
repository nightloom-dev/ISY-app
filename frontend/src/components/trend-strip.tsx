"use client"

import { cn } from "@/lib/utils"
import { SEVERITY_ORDER, type Severity, type TrendBucket } from "@/lib/isy"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

/** Solid `*-line` tokens: the bars are the mark, not a tint behind text. */
const BAR: Record<Severity, string> = {
  critical: "bg-critical-line",
  friction: "bg-friction-line",
  assumption: "bg-assumption-line",
}

const HEIGHT = 64

function total(bucket: TrendBucket): number {
  return SEVERITY_ORDER.reduce((sum, severity) => sum + bucket.counts[severity], 0)
}

/**
 * Signals per bucket, worst at the bottom of the bar.
 *
 * The one thing a log cannot answer: whether it is getting better. Heights are
 * relative to the tallest bucket in the window, so the strip compares the
 * window with itself and never pretends to an absolute scale it does not have.
 *
 * One bar is a day on a short window and a week on a long one (`unitDays`, set
 * by the server), so the heading names the bar rather than the window - the
 * window is chosen in the page header and printing it twice says nothing.
 */
export function TrendStrip({
  buckets,
  unitDays,
}: {
  buckets: TrendBucket[]
  unitDays: number
}) {
  const peak = Math.max(1, ...buckets.map(total))
  const signals = buckets.reduce((sum, bucket) => sum + total(bucket), 0)

  return (
    <section className="flex flex-col gap-2">
      <header className="flex items-baseline justify-between">
        <h2 className="eyebrow text-fg-muted">
          Signals · by {unitDays === 1 ? "day" : "week"}
        </h2>
        <p className="tabular font-mono text-meta text-fg-faint">
          {signals} in {buckets.reduce((sum, bucket) => sum + bucket.prs, 0)} pull requests
        </p>
      </header>

      <div
        className={cn("flex items-end", unitDays === 1 ? "gap-px" : "gap-1")}
        style={{ height: HEIGHT }}
      >
        {buckets.map((bucket) => {
          const count = total(bucket)
          return (
            <Tooltip key={bucket.start}>
              <TooltipTrigger
                render={
                  <div className="flex h-full flex-1 cursor-default flex-col justify-end gap-px" />
                }
              >
                {count === 0 ? (
                  // A week with nothing is not a gap in the data; it is a clean
                  // week, and it gets a baseline rather than empty air.
                  <span aria-hidden className="h-px w-full rounded-xs bg-fg-faint opacity-30" />
                ) : (
                  SEVERITY_ORDER.map((severity) => {
                    const value = bucket.counts[severity]
                    if (value === 0) return null
                    return (
                      <span
                        key={severity}
                        aria-hidden
                        style={{ height: Math.max(2, (value / peak) * HEIGHT) }}
                        className={cn("w-full rounded-xs", BAR[severity])}
                      />
                    )
                  }).reverse()
                )}
              </TooltipTrigger>
              <TooltipContent side="top">
                {`${unitDays === 1 ? bucket.start : `week of ${bucket.start}`} · ${count} signal${
                  count === 1 ? "" : "s"
                } · ${bucket.prs} PR`}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
    </section>
  )
}
