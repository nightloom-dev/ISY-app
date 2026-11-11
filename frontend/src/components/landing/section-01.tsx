import { ChevronDown } from "lucide-react"

import { highlightTranscript } from "@/lib/highlight"

import { Claim, Section } from "./chrome"
import { HeroReplica } from "./hero-replica"
import { HERO_TRANSCRIPT } from "./hero-session"

/**
 * 01 · full · base · 72 · pinnacle · claim left · low density
 *
 * The peak of the page: one finished session, one line back. The claim sits
 * left at the gutter the replica starts from, with the lead under it - the
 * whole head of the page is that one column, so the eye falls straight from the
 * claim into the frame. The replica is the widest object on the page on
 * purpose: everything after it is narrower, so the argument reads as opening
 * here and then closing in.
 *
 * It is drawn in the product's own tokens rather than the landing's, for the
 * same reason 04's pull request is drawn in GitHub's: the frame is a claim
 * about what the reader will actually see, so it has to be that thing and not
 * an illustration of it. It is now that thing literally - `hero-replica.tsx`
 * imports the report screen's own components and feeds them a session
 * (`hero-session.ts`) instead of an API answer, so the frame cannot drift from
 * the screen it promises.
 *
 * The session is the destructive-command fixture's: a dropped database and a
 * recursive delete, neither of which the diff can carry. The findings name no
 * file because `detectDestructiveCommand` sets none - a dropped database is not
 * a file, which is the same reason the diff has nothing to show.
 *
 * The head plays once, on a fixed clock rather than on an observer: it is above
 * the fold, so there is nothing to wait for. The order is the argument - claim,
 * then its turn, then the lead, then the frame. Every step is `opacity` and
 * `transform` under `animation-fill-mode: both`, so the first frame is the
 * final layout with parts of it still transparent and nothing reflows. `reduce`
 * gets the end state through the `reveal` class (`globals.css`), not a slower
 * version of the same trip. Inside the frame nothing is timed: the replica is
 * live, and a note that fades in is a note the reader's first click races.
 */
export async function Section01() {
  // Shiki on the server, exactly as the report page does it: the grammars are
  // megabytes and have no business in a landing page's bundle. The landing is
  // statically rendered, so this runs at build time and costs the reader
  // nothing.
  const transcript = await highlightTranscript(HERO_TRANSCRIPT)

  return (
    <Section id="s01" surface="base" padding={72} width="full" still>
      <div className="mb-l-block md:mb-24">
        <Claim scale="pinnacle" className="mb-l-stack max-w-[16em] md:mb-8">
          {/* Two blocks rather than one balanced paragraph: the line break
              belongs on the full stop, and the second sentence is the turn the
              whole claim is built on - it arrives once the first has been
              read, which is the shortest version of the argument the page
              then spends nine sections making. */}
          <span className="reveal block animate-hero-rise">
            The diff shows what shipped.
          </span>
          <span
            className="reveal block animate-hero-rise"
            style={{ animationDelay: "140ms" }}
          >
            Not what happened.
          </span>
        </Claim>

        <p
          className="reveal max-w-l-prose animate-hero-rise text-l-lead-sm text-fg-muted md:text-l-lead"
          style={{ animationDelay: "300ms" }}
        >
          ISY reads the transcript the CLI already left on disk and returns one
          checkable sentence about what happened in the session - with the file
          and with the moment.
        </p>
      </div>

      <div
        className="reveal animate-hero-frame"
        style={{ animationDelay: "220ms" }}
      >
        <HeroReplica transcript={transcript} />
      </div>

      {/* The hero closes on a finished frame, and a finished frame is a reason
          to stop. This is the one mark on the page that says otherwise, and it
          only starts once the sequence above has settled. */}
      <div aria-hidden className="mt-l-stack flex justify-center md:mt-10">
        <ChevronDown className="reveal size-5 animate-hero-cue text-fg-faint motion-reduce:animate-none" />
      </div>
    </Section>
  )
}
