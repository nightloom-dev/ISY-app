"use client"

import { useEffect, type ReactNode } from "react"
import Link from "next/link"
import { Lock } from "lucide-react"

import { capture } from "@/components/posthog"
import { PRICING_PATH } from "@/lib/routes"
import { cn } from "@/lib/utils"

/**
 * Both halves of the only funnel this product has - a plan stopping someone,
 * and them going to look at the plans. `surface` says which wall they hit; the
 * click alone would arrive at `/pricing` from four other places too.
 *
 * This is why the file is a client component: `shown` is the half that has to
 * be counted where it happens, and a link's own navigation cannot report the
 * wall it was standing in front of.
 */
function useUpsell(surface: string): () => void {
  useEffect(() => {
    capture("upsell shown", { surface })
  }, [surface])
  return () => capture("upsell clicked", { surface })
}

/** The note under the blurred rows of the repository switcher. */
const LINE = "Unlock all ISY potential with Solo or higher plan"

export function UpsellNote({
  surface = "repos",
  className,
}: {
  surface?: string
  className?: string
}) {
  const clicked = useUpsell(surface)

  return (
    <div className={cn("flex flex-col items-center gap-3 text-center", className)}>
      <p className="text-body text-fg">{LINE}</p>
      <Link
        href={PRICING_PATH}
        onClick={clicked}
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
 * frame. It is dimmed by a flat layer rather than blurred, and only lightly:
 * the screen has to stay recognisable. What lifts the card off it is its own
 * shadow and border, not a darker background - pushing the dim far enough to
 * separate them would hide the thing being sold.
 *
 * `inert` is the whole containment: the preview stays mounted, but no click,
 * link or keystroke reaches it, so none of its handlers fetch anything. Same
 * mechanism the collapsed summary rail uses (`history-view.tsx`).
 */
export function LockedPreview({
  children,
  title,
  features,
  surface = "history",
}: {
  children: ReactNode
  title: string
  features: string[]
  surface?: string
}) {
  const clicked = useUpsell(surface)

  return (
    <div className="relative h-full overflow-hidden">
      <div inert aria-hidden className="pointer-events-none select-none">
        {children}
      </div>
      <div className="absolute inset-0 bg-canvas/45" />
      <div className="absolute inset-0 flex items-center justify-center p-8">
        <div className="flex w-100 flex-col gap-4 rounded-md border border-border-strong bg-panel p-6 shadow-float">
          <Lock aria-hidden className="size-5 self-center text-fg-muted" />
          <h2 className="text-display font-semibold text-fg-strong">{title}</h2>
          <ul className="flex flex-col gap-2">
            {features.map((feature) => (
              <li key={feature} className="flex gap-2.5 text-body text-fg-muted">
                <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-fg-faint" />
                {feature}
              </li>
            ))}
          </ul>
          <Link
            href={PRICING_PATH}
            onClick={clicked}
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
