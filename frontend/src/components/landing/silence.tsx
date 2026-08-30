import { Container } from "./chrome"

/** The one full-bleed band on the page: it interrupts the scroll on purpose. */
export function SilenceBand() {
  return (
    <section className="mt-l-section-sm flex w-full justify-center border-y border-border-subtle bg-panel py-l-section-sm md:mt-l-section md:py-l-section">
      <Container className="flex flex-col gap-l-stack">
        <p className="text-l-h2-sm font-bold text-fg-strong md:text-l-h2">
          Most pull requests get nothing.
        </p>
        <p className="max-w-[722px] text-l-lead-sm text-fg-muted md:text-l-lead">
          No comment, no placeholder, no &ldquo;LGTM&rdquo;. Silence is the
          expected outcome.
        </p>
      </Container>
    </section>
  )
}
