import type { ReactNode } from "react"
import Link from "next/link"
import { Lock } from "lucide-react"

import { PRICING_PATH } from "@/lib/routes"
import { cn } from "@/lib/utils"

/**
 * What a free plan is shown where a paid one would show data.
 *
 * One wording for both places it appears: a screen the plan does not include
 * (`LockedPreview`), and a note under the blurred rows of the repository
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

/**
 * A screen the plan does not include, over the screen it would be.
 *
 * `children` is the real component filled with demo data (`lib/demo-history.ts`):
 * a lock is easier to read against the thing being sold than against an empty
 * frame. It is dimmed by a flat layer rather than blurred — the reader is meant
 * to recognise the screen, and the card above keeps full contrast either way.
 *
 * `inert` is the whole containment: the preview stays mounted, but no click,
 * link or keystroke reaches it, so none of its handlers fetch anything. Same
 * mechanism the collapsed summary rail uses (`history-view.tsx`).
 */
export function LockedPreview({
  children,
  title,
  features,
}: {
  children: ReactNode
  title: string
  features: string[]
}) {
  return (
    <div className="relative h-full overflow-hidden">
      <div inert aria-hidden className="pointer-events-none select-none">
        {children}
      </div>
      <div className="absolute inset-0 bg-canvas/65" />
      <div className="absolute inset-0 flex items-center justify-center p-8">
        <div className="flex w-100 flex-col gap-4 rounded-md border border-border-strong bg-panel p-6">
          <Lock aria-hidden className="size-5 text-fg-muted" />
          <h2 className="text-display font-semibold text-fg-strong">{title}</h2>
          <ul className="flex flex-col gap-2">
            {features.map((feature) => (
              <li key={feature} className="flex gap-2.5 text-body text-fg-muted">
                <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-fg-faint" />
                {feature}
              </li>
            ))}
          </ul>
          <p className="text-meta text-fg-faint">{LINE}</p>
          <Link
            href={PRICING_PATH}
            className={cn(
              "rounded-sm bg-fg-strong px-3 py-2 text-center text-body font-medium text-canvas",
              "transition-opacity duration-fast ease-isy hover:opacity-90"
            )}
          >
            Upgrade
          </Link>
        </div>
      </div>
    </div>
  )
}
