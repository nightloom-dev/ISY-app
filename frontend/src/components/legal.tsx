import type { ReactNode } from "react"
import Link from "next/link"

import { cn } from "@/lib/utils"
import { Footer, Section, TopBar } from "@/components/landing/chrome"

/**
 * The shell the two legal documents wear — `/privacy` and `/terms`.
 *
 * They live outside `(app)` for the same reason the landing and `/contact` do:
 * the route group hangs the rail and a 1280px floor on everything inside it,
 * and these are pages a visitor reads before they have an account at all.
 *
 * Every section is drawn on the first frame: no `Reveal`, so no observer and no
 * `noscript` escape hatch. A document that says what we do with someone's data
 * has to render with scripting off, and a legal page has nothing to stage.
 *
 * `sections` is the single source of the body and of the contents list above it
 * — the same trick `docs/content.tsx` uses. A heading cannot appear in one and
 * be missing from the other, because there is one list.
 *
 * Neither the headings nor that list are numbered. A number in front of a
 * heading is only worth its noise if something cites it, and nothing here does:
 * every cross-reference in both documents is a link to the anchor, which is what
 * a reader can actually follow.
 */

export interface LegalSection {
  /** The anchor. Stable: these get linked to from other sections and from outside. */
  id: string
  heading: string
  body: ReactNode
}

/**
 * One paragraph. The legal pages keep their own copies of these three helpers
 * rather than importing the docs module's: `content.tsx` is a data module that
 * pulls in the whole documentation tree, and a privacy page has no business
 * loading it for one `<p>` class.
 */
export function P({ children }: { children: ReactNode }) {
  return <p className="text-l-body text-fg">{children}</p>
}

/** Mono inside a sentence — a command, a file name, a cookie, a config key. */
export function C({ children }: { children: ReactNode }) {
  return <code className="font-mono text-l-code text-fg-strong">{children}</code>
}

/** A link inside a paragraph, to our own pages or to someone else's. */
export function A({
  href,
  external,
  children,
}: {
  href: string
  external?: boolean
  children: ReactNode
}) {
  const className =
    "text-fg-strong underline underline-offset-4 decoration-border-strong transition-colors duration-[var(--duration-base)] ease-out hover:decoration-fg-muted hover:duration-[var(--duration-fast)]"

  return external ? (
    <a href={href} target="_blank" rel="noreferrer" className={className}>
      {children}
    </a>
  ) : (
    <Link href={href} className={className}>
      {children}
    </Link>
  )
}

/**
 * A flat list of points inside a section. The `+` is drawn and hidden from a
 * screen reader for the same reason it is on `/contact`: the list is already a
 * list, and the glyph is the bullet rather than a word to read out.
 */
export function Points({ items }: { items: readonly ReactNode[] }) {
  return (
    <ul className="grid gap-l-stack-sm">
      {items.map((item, index) => (
        <li key={index} className="flex gap-3 text-l-body text-fg">
          <span aria-hidden className="mt-0.5 select-none font-mono text-l-code text-fg-faint">
            +
          </span>
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  )
}

/**
 * Numbered clauses inside one section — the one list a reader has to be able to
 * quote back at us, which is why it is numbered where the headings are not.
 *
 * The number is the bullet rather than a label beside one: a `+` in front of "3"
 * is two markers for one item, and the second carries no information. It is real
 * content rather than decoration, so it is not hidden from a screen reader —
 * someone citing a clause needs to hear which clause it was.
 */
export function Clauses({ items }: { items: readonly ReactNode[] }) {
  return (
    <ol className="grid gap-l-stack-sm">
      {items.map((item, index) => (
        <li key={index} className="flex gap-3 text-l-body text-fg">
          <span className="shrink-0 font-mono text-l-code text-fg-muted tabular">
            {index + 1}
          </span>
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ol>
  )
}

/**
 * Term on the left, what it means on the right — the shape `/categories` and the
 * docs pages use, so a reader arriving from either finds the same table.
 *
 * `sans` sets the term in our own words rather than in mono. Mono says the term
 * is a string the machine uses — a cookie name, a command — and "Your GitHub
 * account" is not one, so it must not borrow the authority of looking like one.
 */
export function Rows({
  rows,
  sans,
}: {
  rows: readonly { term: string; what: ReactNode }[]
  sans?: boolean
}) {
  return (
    <dl className="grid">
      {rows.map((row) => (
        <div
          key={row.term}
          className="grid gap-l-stack-sm border-t border-border-subtle py-l-stack md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] md:gap-l-gutter"
        >
          <dt
            className={cn(
              "text-fg-strong",
              sans ? "text-l-body" : "font-mono text-l-code-sm md:text-l-code"
            )}
          >
            {row.term}
          </dt>
          <dd className="text-l-body text-fg">{row.what}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * The document.
 *
 * `updated` is a date string written out in full rather than a `Date`: it is the
 * one fact on the page that must not move on its own, and `new Date()` on a
 * server component would re-date the document on every deploy.
 */
export function LegalDoc({
  title,
  lead,
  updated,
  sections,
  sibling,
}: {
  title: string
  lead: string
  updated: string
  sections: readonly LegalSection[]
  /** The other document. Whoever reads one of these usually wants both. */
  sibling: { label: string; href: string }
}) {
  return (
    <main className="w-full">
      <TopBar skipTo="#document" />

      <Section id="document" surface="base" padding={72} width="narrow" still>
        <article className="mx-auto max-w-l-prose">
          <header className="grid gap-l-stack">
            <p className="eyebrow text-fg-muted">Legal</p>
            <h1 className="text-l-h1-sm font-medium text-balance text-fg-strong md:text-l-h1">
              {title}
            </h1>
            <p className="text-l-lead-sm text-fg-muted md:text-l-lead">{lead}</p>
            <p className="font-mono text-l-code-sm text-fg-muted tabular">
              Last updated {updated}
            </p>
          </header>

          {/* Plain anchors off the same array as the body below. */}
          <nav aria-label="Contents" className="mt-l-block border-t border-border-subtle pt-l-stack">
            <ul className="grid gap-2 md:grid-cols-2 md:gap-x-l-gutter">
              {sections.map((section) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="block text-l-caption text-fg-muted transition-colors duration-[var(--duration-base)] ease-out hover:text-fg-strong hover:duration-[var(--duration-fast)]"
                  >
                    {section.heading}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="mt-l-block grid gap-l-block">
            {sections.map((section) => (
              /* `scroll-mt-24` clears the sticky bar: without it a jump from the
                 contents list lands the heading underneath it. */
              <section key={section.id} id={section.id} className="grid gap-l-stack scroll-mt-24">
                <h2 className="text-l-h3 font-medium text-fg-strong">{section.heading}</h2>
                {section.body}
              </section>
            ))}
          </div>

          <div className="mt-l-block border-t border-border-subtle pt-l-stack">
            <Link
              href={sibling.href}
              className="font-mono text-l-code-sm text-fg-muted underline underline-offset-4 hover:text-fg"
            >
              {sibling.label} →
            </Link>
          </div>
        </article>
      </Section>

      <Footer />
    </main>
  )
}
