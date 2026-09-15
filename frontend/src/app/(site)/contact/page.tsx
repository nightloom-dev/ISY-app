import type { Metadata } from "next"

import { Claim, Footer, Section, TopBar } from "@/components/landing/chrome"
import { TELEGRAM, X } from "@/lib/routes"

import { CopyEmail } from "./copy-email"

// Temporary, while the GitHub track is closed: the description, the claim and the
// lead all send everything to the inbox. Put the two-track copy back with the link.
export const metadata: Metadata = {
  title: "Contact — ISY",
  description:
    "Write to the founders directly: the public GitHub track is not open yet, so bugs, requests, billing and security all go to one inbox.",
}

const EMAIL = "hello@example.com"

/**
 * The CTA's shape and motion, outlined instead of filled: as tall and as easy to
 * hit as the email button beside them, one step quieter, so the column still has
 * one primary action.
 */
const CHANNEL =
  "inline-flex h-9 items-center gap-2 rounded-full border border-border-strong px-4 text-l-caption font-semibold text-fg-strong transition-[background-color,border-color,scale] duration-[var(--duration-base)] ease-out hover:border-fg-muted hover:bg-white/[0.06] hover:duration-[var(--duration-fast)] active:scale-[0.99] active:duration-[80ms]"

/** Lucide dropped its brand icons, so both marks are inlined, as `sign-in-button.tsx` does GitHub's. */
function TelegramMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden focusable="false">
      <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
    </svg>
  )
}

function XMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-3.5 fill-current" aria-hidden focusable="false">
      <path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z" />
    </svg>
  )
}

/** Repeated verbatim in 09 and in the top bar; two more copies in one file is one too many. */
const CTA =
  "inline-flex h-9 items-center rounded-full bg-fg-strong px-4 text-l-caption font-semibold text-canvas transition-[background-color,scale] duration-[var(--duration-base)] ease-out hover:bg-white hover:duration-[var(--duration-fast)] active:scale-[0.99] active:duration-[80ms]"

const PUBLIC_ITEMS = [
  "Parser bugs and CLI hooks that never fired",
  "Requests for an agent adapter that does not exist yet",
  "The public roadmap, and what we have not got to",
]

const PRIVATE_ITEMS = [
  "Security disclosures",
  "Enterprise contracts and custom billing",
  "Session traces you cannot share publicly",
]

/** The `+` is drawn and hidden from the reader with a screen reader: the list is already a list. */
function Items({ items }: { items: readonly string[] }) {
  return (
    <ul className="grid gap-4">
      {items.map((item) => (
        <li key={item} className="flex gap-3 text-l-body text-fg-muted">
          <span aria-hidden className="select-none font-mono text-l-code text-fg-faint">
            +
          </span>
          {item}
        </li>
      ))}
    </ul>
  )
}

/**
 * Contact. Outside `(app)` for the same reason the landing and `/pricing` are:
 * the route group's layout hangs the rail and a 1280px floor on everything
 * inside it, and this page is responsive.
 *
 * Two tracks and no form. A form is a third inbox to watch and it hides where
 * the message went; both channels here are ones the sender can see the other
 * end of. The split is the content — public before private, because that is
 * the order the reader is deciding in.
 *
 * No frames: a box says "machine output" everywhere else on the landing, and
 * these two columns are our own words. One rule between them carries the same
 * split with nothing to read around — vertical at `md`, horizontal below it,
 * where the columns are stacked and a left border would divide nothing.
 *
 * Every line in both columns is left-aligned off one edge, and the two blocks
 * are mirrored about the rule rather than both pushed to the left of the page:
 * equal gutters either side of the line are what make it read as the axis of
 * the section.
 *
 *   width    narrow · split
 *   surface  base   · raised
 *   padding  72     · 72
 */
export default function ContactPage() {
  return (
    <main className="w-full">
      {/* The entrance leaves a block at `opacity: 0` until an observer runs.
          Without a script there is no observer and no page. */}
      <noscript>
        <style>{".reveal{opacity:1!important;translate:none!important}"}</style>
      </noscript>

      <TopBar skipTo="#contact-top" />

      {/* `still` for the same reason 01 and the pricing head take it: this is
          the first screen, so it is drawn in its end state on the first frame. */}
      <Section id="contact-top" surface="base" padding={72} width="narrow" still>
        <Claim scale="pinnacle" className="mb-l-stack-lg md:mb-l-stack-lg">
          Two doors. For now, one of them is open.
        </Claim>
        <p className="max-w-l-prose text-l-lead-sm text-fg-muted md:text-l-lead">
          The public tracker is not open yet, so everything comes to one inbox
          with names on it: bugs and adapter requests as well as money and
          security.
        </p>
      </Section>

      <Section id="channels" surface="raised" padding={72} width="split">
        <div className="grid *:min-w-0 md:grid-cols-2">
          {/* Mirrored, not both flush left: each column is one block of
              left-aligned text parked against the rule, so the two tracks sit
              the same gutter away from it and the line reads as the axis of the
              section rather than as the left column's right margin. Below `md`
              there is no rule to mirror — the columns are stacked and both
              blocks start at the same left edge. */}
          <div className="flex flex-col items-start pb-l-block md:items-end md:pb-0 md:pr-l-gutter">
            <div className="flex w-fit flex-col items-start text-left">
              <p className="mb-l-stack-sm font-mono text-l-code-sm tracking-wider text-fg-muted">
                01 · PUBLIC TRACK
              </p>
              {/* The repository is private, so the track is shown for what it
                  will be and closed for now: blurred and inert the way a locked
                  repository is in `repo-select.tsx`, with no link to follow. */}
              <div className="relative">
                <div inert aria-hidden className="pointer-events-none select-none blur-[3px]">
                  <h3 className="mb-l-stack-lg text-l-h3 font-medium text-fg-strong">
                    GitHub Issues &amp; Discussions
                  </h3>
                  <Items items={PUBLIC_ITEMS} />
                  <span className={`${CTA} mt-12`}>Open an issue ↗</span>
                </div>
                <p className="absolute inset-0 m-auto h-fit w-fit rounded-full border border-border-strong bg-canvas px-3 py-1 font-mono text-l-code-sm tracking-wider text-fg-strong">
                  INACCESSIBLE YET
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-col items-start border-t border-border-subtle pt-l-block md:border-l md:border-t-0 md:pl-l-gutter md:pt-0">
            <div className="flex w-fit flex-col items-start text-left">
              <p className="mb-l-stack-sm font-mono text-l-code-sm tracking-wider text-fg-muted">
                02 · PRIVATE TRACK
              </p>
              <h3 className="mb-l-stack-lg text-l-h3 font-medium text-fg-strong">
                Direct founders&rsquo; inbox
              </h3>
              <Items items={PRIVATE_ITEMS} />

              {/* Both ways of using an address, because they are not the same
                  one: the button opens whatever mail client is configured, the
                  line under it copies the string for whoever has none. That
                  line is meta — one row, muted, under the button rather than
                  beside it, where it would push the button off the block's
                  left edge. */}
              <a href={`mailto:${EMAIL}`} className={`${CTA} mt-12`}>
                Email the founders ↗
              </a>
              <p className="mt-l-stack-sm flex flex-wrap items-center gap-2 font-mono text-l-meta text-fg-muted tabular">
                <CopyEmail email={EMAIL} />
                <span aria-hidden>·</span>
                <span>&lt;12h response SLA</span>
              </p>
              {/* The same people where they answer fastest, under an eyebrow
                  of the same kind as the track's own, so the pair reads as a
                  second way through this door rather than a footnote to it. */}
              <p className="mt-l-stack-lg mb-l-stack-sm font-mono text-l-code-sm tracking-wider text-fg-muted">
                FASTEST REPLY
              </p>
              <div className="flex flex-wrap gap-2">
                <a href={TELEGRAM.href} target="_blank" rel="noreferrer" className={CHANNEL}>
                  <TelegramMark />
                  Telegram
                  <span className="font-mono font-normal text-fg-muted">{TELEGRAM.handle}</span>
                </a>
                <a href={X.href} target="_blank" rel="noreferrer" className={CHANNEL}>
                  <XMark />
                  <span className="font-mono font-normal text-fg-muted">{X.handle}</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      </Section>

      <Footer />
    </main>
  )
}
