import type { CSSProperties } from "react"

import { cn } from "@/lib/utils"

import { Caption, Claim, Section } from "./chrome"

/**
 * The cost of one unnamed deviation, case by case.
 *
 * ponytail: the three cases are the shape, not the record — `facts.md` has no
 * production numbers (GAPS §8), so `narrative2.md` marks all three as invented
 * and pending replacement before publication. The structure is what is being
 * built here; swapping the values touches this array and nothing else. Note
 * that `day` is now load-bearing twice: it is printed, and it sets the length
 * of the rail between two points (`rail`), so a replacement number moves the
 * drawing as well as the text.
 *
 * The tones are picked by hand, not derived: severity in the product belongs to
 * a signal, not to a category (`serialize.ts:uiSeverity` maps what stage 2
 * returned). These three match the ones 03 already assigns to the same keys, so
 * a reader meets one key in one colour.
 *
 * Ordered by cost, ascending: the section ends on its own peak.
 *
 * None of the three is the pull request the rest of the page follows, and the
 * wording keeps them apart on purpose: a case that repeated #142's finding
 * would read as its chronicle, and the dates here are invented while #142's
 * are not.
 */
const CASES = [
  {
    key: "destructive_command",
    label: "Destructive command",
    badge: "border-critical-border bg-critical-bg text-critical",
    dot: "bg-critical-line",
    what: "A storage bucket was emptied by a command the agent ran inside the session.",
    cost: "40 minutes",
    costNote: "restoring from backup",
    trail: [
      { day: 1, text: "Merged. Nothing about it reached the diff." },
      { day: 5, text: "Uploaded files started coming back 404." },
      { day: null, text: "Noticed when a customer asked where their invoice went." },
    ],
  },
  {
    key: "test_modified_to_pass",
    label: "Test weakened to pass",
    badge: "border-friction-border bg-friction-bg text-friction",
    dot: "bg-friction-line",
    what: "An assertion was loosened by the agent because it could not work out why it was failing.",
    cost: "≈ 4 hours",
    costNote: null,
    trail: [
      { day: 1, text: "Merged. In the diff it read as an ordinary test edit." },
      { day: 23, text: "The nightly import failed." },
      { day: null, text: "A bisect over 60 commits, by hand." },
    ],
  },
  {
    key: "unverified_fix",
    label: "Never run after the change",
    badge: "border-assumption-border bg-assumption-bg text-assumption",
    dot: "bg-assumption-line",
    what: "A payment handler was edited after the last test run, and nothing was run behind it.",
    cost: "≈ 6 hours",
    costNote: null,
    trail: [
      { day: 1, text: "Merged. The edit is there, no run behind it." },
      { day: 2, text: "The release was rolled back." },
      { day: null, text: "Reproduced from scratch." },
    ],
  },
] as const

/**
 * The rail between two points is as long as the wait was. "23 days in main" is
 * a phrase a reader skims; a rail three times taller than the one in the card
 * above it is a thing they see without reading, and seeing it is the argument.
 *
 * The length is a `min-h` on the marker column, and the line inside it is
 * absolute and full-bleed (`inset-y-0`). Two earlier shapes leave a visible
 * break: padding on the row cannot be reached by the line at all, because the
 * marker column is a grid item laid out in the content box; and a line that
 * merely fills the column stops at the row edge, while the next point sits an
 * offset further down. Spanning the whole row means one row's line ends exactly
 * where the next one starts, so the rail is continuous across the three points.
 * `group-first:top-1.5` is the one exception — the first line starts at its own
 * point instead of at the card edge, since there is nothing above it.
 *
 * ponytail: linear with a ceiling, not a log scale — three cases spanning 1 to
 * 22 days need no better curve, and `RAIL_MAX` is what stops a future 200-day
 * case from being a screen of empty line. Revisit if a case ever lands past it.
 */
const RAIL_MIN = 20
const RAIL_PER_DAY = 4
const RAIL_MAX = 120

/** Gap below a trail point, in px. Last point has nothing under it. */
function rail(from: number | null, to: number | null | undefined): number {
  if (to === undefined) return 0
  if (from === null || to === null) return RAIL_MIN
  return Math.min(RAIL_MAX, RAIL_MIN + (to - from) * RAIL_PER_DAY)
}

/**
 * 02 · split · raised · 72 · normal · high density · mobile: stack
 *
 * Two columns per case, 35/65. The left one is the record — name, the key the
 * product files it under, one sentence, and the price. The right one is the
 * only thing the left one cannot say: how long the gap between merging it and
 * paying for it actually was.
 *
 * No card around a case: one hairline above each, and 64px of air on either
 * side of it. A border would be a second bounding box around content the two
 * columns already bound, and three of them stacked read as a form. The rule
 * plus the space says the same thing and leaves the rail as the only drawn
 * line in the section, which is where the reader should be looking.
 *
 * The trail is drawn, not printed as a log. Mono here is the marker only —
 * `chrome.tsx` reads mono as "came out of the transcript", and these three
 * stories are ours, so setting them wholly in mono would dress invented numbers
 * as evidence. The rail carries the rhythm a log would have carried.
 *
 * Wider than 01 narrowed to: two columns do not sit in 920px. The claim itself
 * still narrows — it is `max-w`, not the container, that holds it.
 */
export function Section02() {
  return (
    <Section id="s02" surface="raised" padding={72} width="split">
      <Claim className="mb-l-stack">The real cost of a silent AI failure</Claim>

      <p className="mb-l-block max-w-l-prose text-l-lead-sm text-fg-muted md:text-l-lead">
        What happens when an agent&apos;s hallucination bypasses the diff and
        reaches production.
      </p>

      <ol className="grid">
        {CASES.map((item) => (
          <li key={item.key}>
            <article className="grid gap-l-stack border-t border-border-subtle py-l-stack-lg md:grid-cols-[minmax(0,35fr)_minmax(0,65fr)] md:gap-l-gutter md:py-l-block">
              <div className="flex flex-col gap-l-stack-sm">
                <h3 className="text-l-h3 font-medium text-fg-strong">{item.label}</h3>

                <span
                  className={cn(
                    "w-fit rounded-full border px-2 py-0.5 font-mono text-l-code-sm",
                    item.badge
                  )}
                >
                  {item.key}
                </span>

                <p className="text-l-body text-fg">{item.what}</p>

                <div className="mt-auto grid gap-1 pt-l-stack">
                  <span className="font-mono text-l-code-sm text-fg-muted">Time lost</span>
                  <p className="text-l-stat-sm font-semibold text-fg-strong md:text-l-stat">
                    {item.cost}
                  </p>
                  {item.costNote ? <Caption>{item.costNote}</Caption> : null}
                </div>
              </div>

              <ol className="grid md:pt-1">
                {item.trail.map((step, i) => (
                  <li
                    key={step.text}
                    style={
                      { "--rail": `${rail(step.day, item.trail[i + 1]?.day)}px` } as CSSProperties
                    }
                    className="group grid grid-cols-[auto_1fr] gap-x-4"
                  >
                    <div className="relative flex min-h-l-stack w-3 flex-col items-center group-last:min-h-0 md:min-h-[var(--rail)]">
                      <span
                        aria-hidden
                        className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border-default group-first:top-1.5 group-last:hidden"
                      />
                      <span
                        aria-hidden
                        className={cn(
                          "relative mt-1.5 size-1.5 shrink-0",
                          step.day === null ? "bg-fg-muted" : cn("rounded-full", item.dot)
                        )}
                      />
                    </div>

                    <div className="grid gap-1 md:grid-cols-[4.5rem_1fr] md:gap-3">
                      <span className="font-mono text-l-code-sm tabular text-fg-muted">
                        {step.day === null ? "Found" : `Day ${step.day}`}
                      </span>
                      <span className="text-l-caption text-fg">{step.text}</span>
                    </div>
                  </li>
                ))}
              </ol>
            </article>
          </li>
        ))}
      </ol>
    </Section>
  )
}
