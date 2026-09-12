import Link from "next/link"

import { PRICING_PATH } from "@/lib/routes"
import { cn } from "@/lib/utils"

/**
 * What a free plan is shown where a paid one would show data.
 *
 * One wording for both places it appears: a screen the plan does not include
 * (`UpsellScreen`), and a note under the blurred rows of the repository
 * switcher (`UpsellNote` in `repo-select.tsx`). Saying it the same way is the
 * point — the reader should recognise the second lock as the same thing as the
 * first.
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
