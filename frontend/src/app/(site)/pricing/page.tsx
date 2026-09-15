import type { Metadata } from "next"

import { Claim, Footer, Section, TopBar } from "@/components/landing/chrome"
import { Pricing } from "@/components/landing/pricing"

export const metadata: Metadata = {
  title: "Pricing — ISY",
  description:
    "Four plans. Silence costs nothing on any of them; what a plan buys is how many pull requests ISY analyses.",
}

/**
 * Only what the product already does. A question the code cannot answer does
 * not get an answer invented for it here — the last one is the single
 * exception, and it is a billing policy rather than a claim about the machine.
 *
 * Public, so nothing here says how the analysis works inside: no stages, no
 * models, no corpus numbers. Those change with every tuning pass, and a buyer
 * cannot act on them.
 */
const FAQ = [
  {
    q: "What actually leaves my machine?",
    a: "Transcripts of agent sessions run inside a git repository, with the repository, branch and commits they belong to — and only once isy init has connected the machine. Nothing else on disk is sent, and the transcripts travel redacted.",
  },
  {
    q: "Is my transcript rewritten?",
    a: "Never on disk: the transcript is evidence, and its hash has to keep being true. What is uploaded is a copy — secrets replaced by placeholders, absolute paths rewritten to repo-relative or to ~/…, prompts and the agent's thinking never quoted back.",
  },
  {
    q: "Which pull requests get a comment?",
    a: "The ones a session of yours matches. The comment carries notes when the session showed something the diff does not, and a one-line summary when it did not. A pull request no session matched gets nothing.",
  },
  {
    q: "What counts toward my plan?",
    a: "One analysis per run over a pull request's sessions. A push that changes nothing since the last run and a pull request with no session behind it count nothing; a very long session counts as several analyses.",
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
    q: "What happens when the month or year ends?",
    a: "Nothing renews by itself: a term is paid up front, so there is nothing to cancel. When it ends the account falls back to Free, and comments already published stay in the pull requests where they were left — nothing is retracted.",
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
          Silence costs nothing on every plan. What a plan buys is how many
          repositories you see and how many pull requests ISY analyses in them.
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
