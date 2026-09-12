import Link from "next/link"

import { PRICING_PATH } from "@/lib/routes"
import { cn } from "@/lib/utils"

/**
 * What a free plan is shown where a paid one would show data.
 *
 * One component for both shapes it takes: a screen the plan does not include
 * (`UpsellScreen`), and a panel laid over content that is drawn but not
 * readable (`UpsellOverlay` in the repository switcher). The wording is the
 * same in both on purpose — the reader should recognise the second lock as the
 * same thing as the first.
 */
const LINE = "Unlock all ISY potential with Solo or higher plan"

export function UpsellNote({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col items-center gap-3 text-center", className)}>
      <p className="text-body text-fg">{LINE}</p>
      <Link
        href={PRICING_PATH}
        className="rounded-sm bg-fg-strong px-3 py-1.5 text-meta text-canvas transition-opacity hover:opacity-90"
      >
        See plans
      </Link>
    </div>
  )
}

/** A whole screen the plan does not include. */
export function UpsellScreen({ what }: { what: string }) {
  return (
    <main className="flex h-full items-center justify-center p-8">
      <div className="flex max-w-md flex-col items-center gap-4 rounded-md border border-border-subtle p-8 text-center">
        <p className="text-meta text-fg-muted">{what}</p>
        <UpsellNote />
      </div>
    </main>
  )
}

/**
 * Laid over content that stays in the DOM behind it, blurred. The content is
 * kept rather than replaced because the point of the lock is to show what is
 * there: a reader who cannot see their own repository names cannot tell a plan
 * from a bug. `aria-hidden` and `inert` go on the blurred half by the caller —
 * unreadable text is still read aloud otherwise.
 */
export function UpsellOverlay({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "absolute inset-0 z-10 flex items-center justify-center rounded-sm bg-canvas/60 p-4 backdrop-blur-[2px]",
        className,
      )}
    >
      <UpsellNote />
    </div>
  )
}
