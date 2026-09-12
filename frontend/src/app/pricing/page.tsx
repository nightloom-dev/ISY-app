import type { Metadata } from "next"

import { Claim, Footer, Section, TopBar } from "@/components/landing/chrome"
import { Pricing } from "@/components/landing/pricing"

export const metadata: Metadata = {
  title: "Pricing — ISY",
  description:
    "Four plans. Stage 0 runs on your machine on every one of them; what a plan buys is how many pull requests reach the model.",
}

/**
 * Only what the product already does. A question the code cannot answer does
 * not get an answer invented for it here — the last one is the single
 * exception, and it is a billing policy rather than a claim about the machine.
 */
const FAQ = [
  {
    q: "What actually leaves my machine?",
    a: "Stage 0 is deterministic, runs locally and makes no model calls — pointed at the transcripts already on your disk it sends nothing at all. A session travels only once a repository is connected, and it travels redacted.",
  },
  {
    q: "Is my transcript rewritten?",
    a: "Never on disk: the transcript is evidence, and its hash has to keep being true. What is uploaded is a copy — secrets replaced by placeholders, absolute paths rewritten to repo-relative or to ~/…, prompts and the agent's thinking never quoted back.",
  },
  {
    q: "Why do most of my pull requests get no comment?",
    a: "Because code decides publication, not the model. On the Codex corpus 73 of 94 eligible pull requests got nothing. Having nothing to say means silence, not a comment saying so.",
  },
  {
    q: "Which agents are supported?",
    a: "Claude Code, Kimi and the Codex CLI, each through its own transcript adapter. gemini-cli is not supported yet.",
  },
  {
    q: "Can I turn categories off?",
    a: "Twice over. A repository narrows them in .isy.yml on the branch, and an account narrows them further with isy settings. A personal setting can only hide more, never bring back what the repository switched off.",
  },
  {
    q: "What happens if I cancel?",
    a: "Billing stops at the end of the period and the account falls back to Free. Comments already published stay in the pull requests where they were left — nothing is retracted.",
  },
]

/**
 * Pricing. Outside `(app)` for the same reason the landing is: the route
 * group's layout hangs the rail and a 1280px floor on everything inside it,
 * and this page is responsive.
 *
 * Three sections, `rhythm.md` props as everywhere on the landing:
 *
 *   width    narrow · full   · narrow
 *   surface  base   · raised · base
 */
export default function PricingPage() {
  return (
    <main className="w-full">
      {/* The entrance leaves a block at `opacity: 0` until an observer runs.
          Without a script there is no observer and no page. */}
      <noscript>
        <style>{".reveal{opacity:1!important;translate:none!important}"}</style>
      </noscript>

      <TopBar skipTo="#pricing-top" />

      {/* `still` for the same reason 01 takes it: this is the first screen, so
          it is drawn in its end state on the first frame. */}
      <Section id="pricing-top" surface="base" padding={72} width="narrow" still>
        <Claim scale="pinnacle" className="mb-l-stack-lg md:mb-l-stack-lg">
          Pay for the pull requests that had something to say.
        </Claim>
        <p className="max-w-l-prose text-l-lead-sm text-fg-muted md:text-l-lead">
          Stage 0 runs on your machine on every plan, and silence costs nothing
          on all of them. What a plan buys is how many repositories are watched
          and how many pull requests reach the model behind them.
        </p>
      </Section>

      <Section id="plans" surface="raised" padding={72} width="full">
        <Pricing />
      </Section>

      <Section id="faq" surface="base" padding={96} width="narrow">
        {/* Centred as one column: the claim and the rows share the prose
            width, and the pair is centred in the narrow container rather than
            parked against its left edge. */}
        <div className="mx-auto max-w-l-prose">
          <Claim scale="major">The questions that come before the card.</Claim>

          {FAQ.map(({ q, a }) => (
            <details
              key={q}
              className="group border-b border-border-subtle py-l-stack first:border-t"
            >
              <summary className="flex cursor-pointer list-none items-start justify-between gap-l-gutter-sm text-l-lead text-fg-strong [&::-webkit-details-marker]:hidden">
                {q}
                <span
                  aria-hidden
                  className="mt-1 shrink-0 text-fg-muted transition-transform duration-[var(--duration-base)] ease-out group-open:rotate-45"
                >
                  +
                </span>
              </summary>
              <p className="mt-l-stack-sm text-l-body text-fg-muted">{a}</p>
            </details>
          ))}
        </div>
      </Section>

      <Footer />
    </main>
  )
}
