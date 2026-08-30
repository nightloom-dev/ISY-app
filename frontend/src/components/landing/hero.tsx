import Link from "next/link"

import { CtaButton, Container, DEMO_REPORT_HREF, Eyebrow, SCOPE_MICROCOPY } from "./chrome"
import { DiffLines, FileRow, Panel, type LandingDiffLine } from "./code"
import { InsightAlert } from "./insight-alert"

const DIFF: LandingDiffLine[] = [
  { kind: "fold", text: " ⋯ 218 unchanged lines" },
  { kind: "context", text: "   })" },
  { kind: "context", text: "" },
  { kind: "context", text: "   it('rejects an expired card', async () => {" },
  { kind: "context", text: "     const res = await checkout(cart, expiredCard)" },
  { kind: "context", text: "" },
  { kind: "add", text: "+    expect(res.status).toBeGreaterThan(0)" },
  { kind: "context", text: "     expect(res.receipt).toBeDefined()" },
  { kind: "context", text: "   })" },
  { kind: "fold", text: " ⋯ 46 unchanged lines" },
]

export function Hero() {
  return (
    <section className="relative flex w-full flex-col items-center overflow-hidden pt-16 md:pt-[120px]">
      {/* Two washes, not one: the white one lifts the whole fold off the
          canvas, the red one sits under the alert so the eye lands there. */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-[420px] left-1/2 h-[760px] w-[1840px] -translate-x-1/2 bg-[radial-gradient(ellipse_50%_50%_at_50%_50%,#ffffff0e_0%,#ffffff07_35%,#ffffff02_70%,#ffffff00_100%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute top-[101px] left-1/2 hidden h-[400px] w-[720px] translate-x-[calc(-50%+272px)] bg-[radial-gradient(ellipse_50%_50%_at_50%_50%,#e9545812_0%,#e9545807_35%,#e9545802_70%,#e9545800_100%)] md:block"
      />

      <Container className="relative flex flex-col items-start gap-l-stack md:flex-row md:items-center md:gap-14">
        <div className="flex flex-col items-start gap-l-stack md:w-[560px] md:shrink-0">
          <Eyebrow>Session-level code review</Eyebrow>
          <h1 className="text-l-h1-sm font-bold text-balance text-fg-strong md:text-l-h1">
            The diff shows what shipped. Not what happened.
          </h1>
          <p className="text-l-lead-sm text-fg md:text-l-lead">
            ISY reads the full CLI-agent session behind a pull request — the
            rollbacks, the silenced errors, the test that got weakened — and
            leaves one comment. Only when there&rsquo;s something to say.
          </p>
          <div className="flex flex-col items-start gap-l-stack-sm">
            <div className="flex flex-wrap items-center gap-4 md:gap-l-stack">
              <CtaButton />
              <Link
                href={DEMO_REPORT_HREF}
                className="text-[15px] font-medium text-fg-muted transition-[color] duration-fast ease-isy hover:text-fg"
              >
                See a live report →
              </Link>
            </div>
            <p className="text-l-caption text-fg-muted">{SCOPE_MICROCOPY}</p>
          </div>
        </div>

        <HeroProof />
      </Container>
    </section>
  )
}

/**
 * The whole argument of the page in one frame: GitHub's view of the change,
 * dimmed, with what ISY has to say about it landing on top of it.
 */
function HeroProof() {
  return (
    <div className="relative mt-6 h-[288px] w-full md:mt-0 md:h-[320px] md:w-[520px] md:shrink-0">
      <Panel className="absolute inset-x-0 top-0 opacity-60">
        <FileRow path="tests/payments/checkout.test.ts" stat="+1  −0" />
        <DiffLines lines={DIFF} />
      </Panel>

      <InsightAlert
        className="absolute top-[168px] right-0 left-0 md:top-[196px] md:right-auto md:left-10 md:w-[480px]"
        time="+18:24"
        body="Written as toBe(200), then weakened to toBeGreaterThan(0) after 4 failed runs. Both edits are inside this PR — the diff only shows the last one."
      />
    </div>
  )
}
