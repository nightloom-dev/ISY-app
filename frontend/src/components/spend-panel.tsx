import { count, durationMs, usd } from "@/lib/format"
import type { SpendData } from "@/lib/isy"

export interface SpendPanelProps {
  spend: SpendData
}

/**
 * What the cascade has spent — the one block on the account screen that is a
 * window rather than a lifetime, so the window is printed next to the heading
 * instead of being left to the reader's assumption.
 *
 * `reused` and `paid` are two different savings: the first is a run an
 * unchanged stage 0 digest answered for free, the second is what was left to
 * pay for. They do not add up to `runs`, and are not meant to — a pull request
 * with no candidates closes at no cost either.
 */
export function SpendPanel({ spend }: SpendPanelProps) {
  const rows: [string, string][] = [
    ["Runs", count(spend.runs)],
    ["Reused verdicts", count(spend.reused)],
    ["Model runs", count(spend.paid)],
    ["Cost", usd(spend.costUsd, 4)],
    ["Tokens in", count(spend.tokensIn)],
    ["Tokens out", count(spend.tokensOut)],
    [
      "Median run",
      spend.medianDurationMs === null ? "—" : durationMs(spend.medianDurationMs),
    ],
  ]

  return (
    <section className="flex flex-col gap-3">
      <header className="flex items-baseline gap-1.5">
        <h2 className="eyebrow text-fg-muted">Spend</h2>
        <span aria-hidden className="eyebrow text-fg-faint">
          ·
        </span>
        <span className="text-meta text-fg-muted">
          last {spend.weeks} weeks
        </span>
      </header>

      <dl className="flex flex-col rounded-md border border-border-default bg-panel px-4 py-2">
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
    </section>
  )
}
