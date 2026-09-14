import type { Metadata } from "next"

import { Claim, Footer, Section, TopBar } from "@/components/landing/chrome"

import { CopyEmail } from "./copy-email"

export const metadata: Metadata = {
  title: "Contact — ISY",
  description:
    "Two tracks, split by what the message is: everything technical in the open on GitHub, everything about money or security straight to the founders.",
}

/** The repository the docs already clone from — a rename moves both. */
const ISSUES_URL = "https://github.com/nightloom-dev/ISY/issues"

const EMAIL = "founders@isy.dev"

const TELEGRAM = { handle: "@unwinned", href: "https://t.me/unwinned" }
const X = { handle: "@0xunwinned", href: "https://x.com/0xunwinned" }

/** The copy line's own hover, so the links in the row under it read as the same kind of thing. */
const META_LINK =
  "transition-colors duration-[var(--duration-base)] ease-out hover:text-fg-strong hover:duration-[var(--duration-fast)]"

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
          Two doors. The one you take depends on what you carry.
        </Claim>
        <p className="max-w-l-prose text-l-lead-sm text-fg-muted md:text-l-lead">
          Anything technical belongs where everyone can read it and read the
          answer. Anything about money or security belongs in one inbox with
          names on it.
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
              <h3 className="mb-l-stack-lg text-l-h3 font-medium text-fg-strong">
                GitHub Issues &amp; Discussions
              </h3>
              <Items items={PUBLIC_ITEMS} />
              <a
                href={ISSUES_URL}
                target="_blank"
                rel="noreferrer"
                className={`${CTA} mt-12`}
              >
                Open an issue ↗
              </a>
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
              {/* The same people where they answer fastest. Meta like the row
                  above, not a second button: the email stays the one call to
                  action in this column. */}
              <p className="mt-2 flex flex-wrap items-center gap-2 font-mono text-l-meta text-fg-muted">
                <a href={TELEGRAM.href} target="_blank" rel="noreferrer" className={META_LINK}>
                  Telegram {TELEGRAM.handle} ↗
                </a>
                <span aria-hidden>·</span>
                <a href={X.href} target="_blank" rel="noreferrer" className={META_LINK}>
                  X {X.handle} ↗
                </a>
              </p>
            </div>
          </div>
        </div>
      </Section>

      <Footer />
    </main>
  )
}
