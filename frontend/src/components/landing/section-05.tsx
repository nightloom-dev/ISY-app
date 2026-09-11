import { cn } from "@/lib/utils"

import { Claim, Provenance } from "./chrome"
import { Reveal } from "./reveal"

/**
 * The body `report.ts` returns when the analysis ran and nothing cleared the
 * bar. It is quoted rather than paraphrased because the claim is about the
 * exact text a reader gets — and the answer is that on most pull requests they
 * get none of it at all.
 */
const STATE = "Analysed, nothing above the publication threshold."

/**
 * The Codex corpus, one mark per eligible pull request: the silent ones first,
 * the published ones as the lit tail. The reader is not meant to count — the
 * point is the proportion of the row that never lights up.
 *
 * Claude stays a line of text below. Drawn as a second row it would show 7 of
 * 23 and read as the opposite of the sentence above it; the honest place for a
 * ratio that weak is prose, not a picture that flatters it.
 */
const ELIGIBLE = 94
const SILENT = 73

/**
 * 05 · band · canvas · full-bleed · minor · the one section that is not a screen
 *
 * The turn, and the one section whose object is emptiness. It used to be a
 * full-padding section with a sentence floating in the middle of it, and that
 * was the mistake: a screen of void cannot be seen as void. The reader gets one
 * sentence and darkness running past both edges of the viewport, with no way to
 * tell a deliberate pause from a page that ran out. A band is visible whole —
 * top rule, sentence, bottom rule — so its shortness is measurable against the
 * sections either side, and the brevity performs the claim. The section that
 * says the reader gets nothing takes the least scroll on the page.
 *
 * It is not a `Section`: the rules have to reach both edges of the viewport,
 * and `Section` puts `className` on the width container inside the bleed. The
 * padding is `PADDING[72]` copied by hand — the band is a fourth rhythm class,
 * not a section with smaller numbers, and `rhythm.md` has three.
 *
 * The surface is `canvas`, not `sunken`, for one concrete reason: 06 below is
 * also `sunken`, and at this height the shared background welds the band to it
 * as a header. Canvas is darker than both neighbours, so the band reads as a
 * slot cut out of the page, and the hairlines close it.
 */
export function Section05() {
  return (
    <section
      id="s05"
      className="w-full border-y border-border-subtle bg-canvas py-9 md:py-18"
    >
      <div className="mx-auto w-full px-l-gutter-sm md:px-16">
        <Reveal>
          <Claim scale="minor" center className="mb-l-stack">
            On a pull request where nothing happened, the reader gets nothing —
            no comment, and no placeholder either.
          </Claim>
        </Reveal>

        {/* `motion.md` beat 05: the group enters 160ms behind the claim, so the
            reader has the sentence before the row that answers it. The delay is
            on the whole group — the dots inside it do not fill one by one. */}
        <Reveal delay={160} className="grid justify-items-center gap-l-stack-sm text-center">
          <p className="font-mono text-l-code text-fg-muted">{STATE}</p>

          <div aria-hidden className="flex flex-wrap justify-center gap-1.5">
            {Array.from({ length: ELIGIBLE }, (_, i) => (
              <span
                key={i}
                className={cn(
                  "size-1.5 rounded-full",
                  i < SILENT ? "bg-fg-faint" : "bg-fg-strong"
                )}
              />
            ))}
          </div>

          <Provenance className="tabular">
            Codex: 330 rollouts, 94 eligible, 73 silent — one mark each · Claude:
            23 eligible, 7 silent
          </Provenance>
        </Reveal>
      </div>
    </section>
  )
}
