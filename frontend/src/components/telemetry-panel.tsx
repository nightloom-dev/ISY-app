import { count, durationMs } from "@/lib/format"
import type { SpendData } from "@/lib/isy"

export interface TelemetryPanelProps {
  spend: SpendData
}

/**
 * The technical log: what the cascade did, in the units it measures itself in.
 * Money is not here - it belongs next to the plan, where the reader is already
 * asking what they owe - and the window is printed beside the heading rather
 * than left to assumption, because it is the one block that is not the cycle.
 *
 * `reused` and `paid` are two different savings: the first is a run an
 * unchanged stage 0 digest answered for free, the second is what was left to
 * pay for. They do not add up to `runs`, and are not meant to - a pull request
 * with no candidates closes at no cost either.
 */
export function TelemetryPanel({ spend }: TelemetryPanelProps) {
  const rows: [string, string][] = [
    ["Runs", count(spend.runs)],
    ["Reused verdicts", count(spend.reused)],
    ["Model runs", count(spend.paid)],
    ["Tokens in", count(spend.tokensIn)],
    ["Tokens out", count(spend.tokensOut)],
    [
      "Median run",
      spend.medianDurationMs === null ? "-" : durationMs(spend.medianDurationMs),
    ],
  ]

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-baseline gap-1.5">
        <h2 className="eyebrow text-fg-muted">Telemetry</h2>
        <span aria-hidden className="eyebrow text-fg-faint">
          ·
        </span>
        <span className="text-meta text-fg-muted">last {spend.weeks} weeks</span>
      </header>

      <dl className="flex flex-col">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="flex h-8 items-center gap-2 border-b border-border-subtle last:border-b-0"
          >
            <dt className="text-meta text-fg-muted">{label}</dt>
            <span className="flex-1" />
            <dd className="tabular font-mono text-code text-fg">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
