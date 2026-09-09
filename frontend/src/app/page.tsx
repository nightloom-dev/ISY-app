import type { Metadata } from "next"

import { TopBar } from "@/components/landing/chrome"
import { Section01 } from "@/components/landing/section-01"
import { Section02 } from "@/components/landing/section-02"
import { Section03 } from "@/components/landing/section-03"
import { Section04 } from "@/components/landing/section-04"
import { Section05 } from "@/components/landing/section-05"
import { Section06 } from "@/components/landing/section-06"
import { Section07 } from "@/components/landing/section-07"
import { Section08 } from "@/components/landing/section-08"
import { Section09 } from "@/components/landing/section-09"

export const metadata: Metadata = {
  title: "ISY — what the agent decided, and what the diff does not show",
  description:
    "ISY reads the transcript of a finished agent session and returns one checkable sentence about what happened in it — with the file and with the moment.",
}

/**
 * The landing. It lives at the root rather than under `(app)` on purpose: the
 * route group's layout hangs the rail and a 1280px floor on everything inside
 * it, and this is the one responsive surface in the product.
 *
 * Section order is `narrative2.md`; above it sits a stub top bar and nothing
 * else — no CTA band, no footer. Each section's surface, width, vertical
 * padding and claim scale come from `rhythm.md` and are passed as props, so
 * the rhythm is readable from this file alone:
 *
 *   width    full · narrow · full · split · full · full · split · narrow · narrow
 *   surface  base · raised · raised · raised · sunken · sunken · base · base · raised
 */
export default function LandingPage() {
  return (
    <main className="w-full">
      {/* The entrance leaves a block at `opacity: 0` until an observer runs.
          Without a script there is no observer and no page. */}
      <noscript>
        <style>{".reveal{opacity:1!important;translate:none!important}"}</style>
      </noscript>

      <TopBar />
      <Section01 />
      <Section02 />
      <Section03 />
      <Section04 />
      <Section05 />
      <Section06 />
      <Section07 />
      <Section08 />
      <Section09 />
    </main>
  )
}
