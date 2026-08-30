import type { Metadata } from "next"

import { Artifacts } from "@/components/landing/artifacts"
import {
  FinalCta,
  LandingFooter,
  LandingNav,
} from "@/components/landing/chrome"
import { Gate } from "@/components/landing/gate"
import { Hero } from "@/components/landing/hero"
import { Privacy } from "@/components/landing/privacy"
import { SilenceBand } from "@/components/landing/silence"
import { Stages } from "@/components/landing/stages"
import { TheGap } from "@/components/landing/the-gap"
import { TwoViews } from "@/components/landing/two-views"

export const metadata: Metadata = {
  title: "ISY — the diff shows what shipped, not what happened",
  description:
    "ISY reads the full CLI-agent session behind a pull request and leaves one comment. Only when there's something to say.",
}

/** The one responsive page in the app; the product screens live under `(app)`. */
export default function LandingPage() {
  return (
    <main className="flex w-full flex-col items-center overflow-x-hidden bg-canvas">
      <LandingNav />
      <Hero />
      <TheGap />
      <TwoViews />
      <Artifacts />
      <SilenceBand />
      <Stages />
      <Gate />
      <Privacy />
      <FinalCta />
      <LandingFooter />
    </main>
  )
}
