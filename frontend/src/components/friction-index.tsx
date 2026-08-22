import { cn } from "@/lib/utils"
import { duration, tokens as fmtTokens } from "@/lib/format"
import { THRESHOLD_CLASS, THRESHOLD_LABEL, thresholdOf } from "@/lib/isy"

export interface FrictionIndexProps {
  score: number
  iterations: number
  durationSec: number
  tokens?: number
}

const SEGMENTS = 5

/**
 * COMPONENTS §D. `ceil` is deliberate: with `floor`, score 1 renders an empty
 * bar and reads as a failed load rather than as "clean".
 */
export function FrictionIndex({
  score,
  iterations,
  durationSec,
  tokens,
}: FrictionIndexProps) {
  const threshold = thresholdOf(score)
  const filled = Math.ceil(score / 2)

  const stats: string[] = [
    `Iterations ${iterations}`,
    `Time ${duration(durationSec)}`,
  ]
  if (tokens !== undefined) stats.push(`Tokens ${fmtTokens(tokens)}`)

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <header className="flex items-center justify-between">
          <h2 className="eyebrow text-fg-muted">Friction index</h2>
          <span className={cn("eyebrow", THRESHOLD_CLASS[threshold].fg)}>
            {THRESHOLD_LABEL[threshold]}
          </span>
        </header>

        <div
          className="flex h-2 gap-1"
          role="meter"
          aria-label="Friction index"
          aria-valuenow={score}
          aria-valuemin={1}
          aria-valuemax={10}
          aria-valuetext={`${score} of 10, ${THRESHOLD_LABEL[threshold]}`}
        >
          {Array.from({ length: SEGMENTS }, (_, i) => (
            <span
              key={i}
              aria-hidden
              style={{ transitionDelay: `${i * 40}ms` }}
              className={cn(
                // The one non-functional animation in the system: segments
                // settle in from the left on first paint. @starting-style needs
                // no JS, and the global prefers-reduced-motion rule kills it.
                "h-2 flex-1 rounded-sm transition-opacity duration-fast ease-isy starting:opacity-0",
                i < filled
                  ? cn(THRESHOLD_CLASS[threshold].bg, "opacity-100")
                  : "bg-fg-faint opacity-30"
              )}
            />
          ))}
        </div>

        <p className="tabular font-mono text-display">
          <span className={THRESHOLD_CLASS[threshold].fg}>{score}</span>
          <span className="text-fg-muted"> / 10</span>
        </p>
      </div>

      <p className="tabular flex flex-wrap items-center gap-x-2 font-mono text-meta text-fg-muted">
        {stats.map((s, i) => (
          <span key={s} className="contents">
            {i > 0 && (
              <span aria-hidden className="text-fg-faint">
                ·
              </span>
            )}
            <span className="whitespace-nowrap">{s}</span>
          </span>
        ))}
      </p>
    </section>
  )
}
