import type { Metadata } from "next"
import Link from "next/link"

import { TELEGRAM, X } from "@/lib/routes"

export const metadata: Metadata = {
  title: "Support — ISY",
}

/** The upsell's button (`components/upsell.tsx`): the filled link the product screens already use. */
const CHANNEL =
  "rounded-sm bg-fg-strong px-3 py-1.5 text-meta text-canvas transition-opacity hover:opacity-90"

export default function SupportPage() {
  return (
    <div className="flex min-h-full">
      <div className="min-w-0 flex-1 px-8 py-6">
        <div className="flex max-w-260 flex-col gap-6">
          <header className="flex items-center justify-between">
            <h1 className="text-display font-semibold text-fg-strong">
              Support
            </h1>
          </header>

          <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-border-subtle p-12 text-center">
            <p className="text-body font-medium text-fg">
              Need help or have questions?
            </p>
            <p className="max-w-110 text-meta text-fg-muted">
              For the fastest help, message us on Telegram or X — that is where
              we answer first.
            </p>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
              <a href={TELEGRAM.href} target="_blank" rel="noreferrer" className={CHANNEL}>
                Telegram {TELEGRAM.handle} ↗
              </a>
              <a href={X.href} target="_blank" rel="noreferrer" className={CHANNEL}>
                X {X.handle} ↗
              </a>
            </div>

            <p className="mt-2 text-meta text-fg-muted">
              Setup, commands and troubleshooting are in the{" "}
              <Link href="/docs" className="underline underline-offset-4 hover:text-fg">
                docs
              </Link>
              .
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
