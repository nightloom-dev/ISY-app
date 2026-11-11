import type { Metadata } from "next"

import { Footer, TopBar } from "@/components/landing/chrome"
import { Section01 } from "@/components/landing/section-01"
import { Section02 } from "@/components/landing/section-02"
import { Section03 } from "@/components/landing/section-03"
import { Section04 } from "@/components/landing/section-04"
import { Section05 } from "@/components/landing/section-05"
import { Section06 } from "@/components/landing/section-06"
import { Section07 } from "@/components/landing/section-07"
import { Section09 } from "@/components/landing/section-09"

export const metadata: Metadata = {
  title: "ISY - what the agent decided, and what the diff does not show",
  description:
    "ISY reads the transcript of a finished agent session and returns one checkable sentence about what happened in it - with the file and with the moment.",
}

/**
 * The landing. It lives at the root rather than under `(app)` on purpose: the
 * route group's layout hangs the rail and a 1280px floor on everything inside
 * it, and this is the one responsive surface in the product.
 *
 * Section order is `narrative2.md`; above it sits a stub top bar and below it
 * the same footer every other public page ends with. Each section's surface, width, vertical
 * padding and claim scale come from `rhythm.md` and are passed as props, so
 * the rhythm is readable from this file alone:
 *
 *   width    full · narrow · full · split · full · full · split · narrow
 *   surface  base · raised · raised · raised · sunken · sunken · base · raised
 *
 * There is no 08 between 07 and 09 any more: it audited local transcripts with
 * the on-machine analysis, and how ISY analyses is not something the public
 * page shows.
 */
export default function LandingPage() {
  return (
    <main className="w-full">
      {/* The entrance leaves a block at `opacity: 0` until an observer runs.
          Without a script there is no observer and no page. */}
      <noscript>
        <style>{".reveal{opacity:1!important;translate:none!important}"}</style>
      </noscript>

      {/* The hero sequence is a CSS animation, so it starts on the first frame
          - mid-load, while fonts swap and the replica hydrates, which is the
          flicker. Held paused on a class set before the hero is parsed and
          released on `load`; the steps are `both`, so a held hero is the final
          layout at its start state and nothing reflows when it plays. Without
          a script the class is never set and the sequence plays as before. The
          1.5s cap is the floor under a resource that loads slowly or not at
          all: an unread hero is worse than a slightly early one. */}
      <script
        dangerouslySetInnerHTML={{
          __html:
            "var r=function(){document.documentElement.classList.remove('hero-hold')};document.documentElement.classList.add('hero-hold');addEventListener('load',r,{once:true});setTimeout(r,1500)",
        }}
      />

      <TopBar />
      <Section01 />
      <Section02 />
      <Section03 />
      <Section04 />
      <Section05 />
      <Section06 />
      <Section07 />
      <Section09 />
      <Footer />
    </main>
  )
}
