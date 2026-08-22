import { cn } from "@/lib/utils"
import { THRESHOLD_CLASS, THRESHOLD_LABEL, thresholdOf } from "@/lib/isy"

export interface ScoreBlockProps {
  score: number | null
  /** Hide the threshold word — pending and re-analyzing cards have no threshold yet. */
  showThreshold?: boolean
  className?: string
  /** Native tooltip — used by the re-analyzing card to explain the stale score. */
  title?: string
}

/** HOMEPAGE_SPEC §2.C — the biggest thing on the triage screen. */
export function ScoreBlock({
  score,
  showThreshold = true,
  className,
  title,
}: ScoreBlockProps) {
  const threshold = score === null ? null : thresholdOf(score)

  return (
    <div
      title={title}
      className={cn("flex w-16 shrink-0 flex-col gap-1", className)}
    >
      <span
        className={cn(
          "tabular font-mono text-display",
          threshold ? THRESHOLD_CLASS[threshold].fg : "text-fg-faint"
        )}
      >
        {score ?? "──"}
      </span>
      <span className="tabular font-mono text-meta text-fg-faint">/10</span>
      {threshold && showThreshold && (
        <span className={cn("eyebrow", THRESHOLD_CLASS[threshold].fg)}>
          {THRESHOLD_LABEL[threshold]}
        </span>
      )}
    </div>
  )
}
