import { cn } from "@/lib/utils"
import { duration } from "@/lib/format"
import { THRESHOLD_CLASS, type FollowThrough, type SpendSummary } from "@/lib/isy"

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-body text-fg-muted">{label}</span>
      <span className={cn("tabular font-mono text-meta", tone ?? "text-fg")}>{value}</span>
    </div>
  )
}

/**
 * What the window cost. Every number here is already written on each run and
 * was read by nobody (`queue.ts:recordAnalysis`). `reused` is the one that
 * matters on a free plan: those runs called no model at all.
 */
export function SpendPanel({ spend }: { spend: SpendSummary }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="eyebrow text-fg-muted">Spend</h2>
      <div className="flex flex-col gap-1">
        <Stat label="Runs" value={String(spend.runs)} />
        <Stat label="Reused" value={String(spend.reused)} tone="text-ok" />
        <Stat label="Paid" value={String(spend.paid)} />
        <Stat
          label="Cost"
          value={spend.costUsd > 0 ? `$${spend.costUsd.toFixed(4)}` : "$0"}
        />
        <Stat
          label="Median run"
          value={
            spend.medianDurationMs === null
              ? "—"
              : duration(Math.round(spend.medianDurationMs / 1000))
          }
        />
      </div>
    </section>
  )
}

const SEGMENTS = 5

/**
 * How much of what ISY said was acted on, over the pull requests that were
 * pushed to again — with one run there is no "after" to read.
 *
 * ponytail: "gone by the last run" is not proof of a fix (`history.ts:followThrough`),
 * so the panel prints the pair it counted and lets the reader judge the rate.
 */
export function FollowThroughPanel({ data }: { data: FollowThrough }) {
  const seen = data.resolved + data.outstanding
  const rate = seen === 0 ? null : data.resolved / seen
  // Same five-segment meter as the friction index, so the two read as one system.
  const filled = rate === null ? 0 : Math.ceil(rate * SEGMENTS)
  const tone = rate === null || rate < 0.4 ? "critical" : rate < 0.7 ? "friction" : "ok"

  return (
    <section className="flex flex-col gap-2">
      <header className="flex items-baseline justify-between">
        <h2 className="eyebrow text-fg-muted">Follow-through</h2>
        <span className={cn("eyebrow", THRESHOLD_CLASS[tone].fg)}>
          {rate === null ? "NO DATA" : `${Math.round(rate * 100)} %`}
        </span>
      </header>

      <div
        className="flex h-2 gap-1"
        role="meter"
        aria-label="Follow-through"
        aria-valuenow={rate === null ? 0 : Math.round(rate * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        {Array.from({ length: SEGMENTS }, (_, i) => (
          <span
            key={i}
            aria-hidden
            className={cn(
              "h-2 flex-1 rounded-sm",
              i < filled ? THRESHOLD_CLASS[tone].bg : "bg-fg-faint opacity-30"
            )}
          />
        ))}
      </div>

      <p className="tabular font-mono text-meta text-fg-faint">
        {seen === 0
          ? "No pull request in this window was pushed to twice."
          : `${data.resolved} resolved · ${data.outstanding} still open · ${data.prs} PR`}
      </p>
    </section>
  )
}
