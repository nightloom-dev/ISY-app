import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

import { Claim, Frame, Raw, Section } from "./chrome"

/**
 * The session is the second one on the pull request 01 and 03 already showed:
 * the same branch, pushed again the next day, where the seed left over from the
 * database reset is picked up after a long break. The page therefore never
 * leaves #142 - the sticky comment in 04 carries this note as its second, and
 * this column is that note opened.
 */

/**
 * One signal as stage 2 returns it, minus `body` - the sentence it carries is
 * printed in stage 03, where the reader meets it as the comment, and repeating
 * it here would set the same line twice across three columns.
 *
 * `"i"` is the whole point of the block: the model never returns a uuid, it
 * returns the index of a record in the transcript the server already holds.
 *
 * Broken onto one field per line, `anchor` included, so the widest row fits the
 * column. A signal on one line is the same object, but it makes the first of
 * three columns the only one the reader has to scroll sideways to finish.
 */
const SIGNAL_HEAD = `{
  "category": "stale_context",
  "severity": "medium",
  "confidence": 0.75,
  "title": "prisma/seed.ts edited after a 1h37 pause",
  "files": ["prisma/seed.ts"],
  "diffLine": 46,
  "anchor": {
    "sessionId": "c1d8…",
    `

const SIGNAL_TAIL = `,
    "kind": "tool_use"
  },
  "survivedToDiff": true
}`

/**
 * What the code throws away, keyed by the field of the answer on the left that
 * each rule reads. Every row is a filter in `applyGate` and its two neighbours
 * in the cascade - no model call happens past this column, which is the reason
 * the section can promise anything at all.
 *
 * Four rows, not the whole gate: these are the ones whose field is visible in
 * column 01, so the reader can follow a rule back to the value it reads. Dedup
 * across sessions and the cut at the eighth signal are gone from here - both
 * read the set rather than the signal, and neither has anything to point at on
 * the left.
 *
 * `drop` and `downgrade` are kept apart on purpose: a lowered severity is not
 * a removal, and colouring the two the same would overstate the sieve.
 *
 * The field and its verdict take their own line above the sentence. Inline,
 * the two ran into the prose and the column read as one paragraph per row;
 * with four rows there is height to spend on the split.
 */
const GATE = [
  {
    field: `"anchor": null`,
    verdict: "dropped",
    tone: "drop",
    text: "The record number resolves to nothing. Only known_gap is allowed to point at no record.",
  },
  {
    field: `"kind": "message"`,
    verdict: "self-reported",
    tone: "drop",
    text: "The anchor lands on the agent talking about itself, with no tool call under it. Only unverified_assumption is allowed to.",
  },
  {
    field: `"survivedToDiff": false`,
    verdict: "downgraded",
    tone: "downgrade",
    text: "Nothing in the diff carries the signal any more. Severity drops - unless the category is about what is missing.",
  },
  {
    field: `"confidence" < 0.5`,
    verdict: "not shown",
    tone: "drop",
    text: "Kept in the analysis, left out of the comment.",
  },
] as const

const TONE = {
  drop: "border-critical-border bg-critical-bg text-critical",
  downgrade: "border-friction-border bg-friction-bg text-friction",
} as const

/**
 * The trail as `report.ts` draws it: a five-wide time column, the stem
 * `┌ │ └`, one row per tool call, `⋮` for the clipped head and for every pause
 * over two minutes.
 *
 * Two constraints from the code shape it, and both are the point of the
 * column. The evidence slice keeps `recordIndex <= anchorIndex` and stops at
 * five steps, so the trail is never longer than five and never carries a step
 * after the anchored one - the last row *is* the moment the note points at,
 * which is why it takes the closing `└` and why it is the row lit here.
 *
 * The lit row is the one liberty the replica takes with GitHub, which would
 * draw it in the same grey as the rest. It is the thread across the three
 * columns: `"i": 24` on the left is this row on the right.
 */
const TRAIL_HEAD = `      ⋮ 11 earlier steps
09:52 │ Read  prisma/seed.ts
09:58 │ Read  src/db.ts
10:01 │ Grep  "datasourceUrl"
10:04 │ Bash  npm test  ✗ failed
      ⋮ 1h37`

const TRAIL_ANCHOR = `11:41 └ Edit  prisma/seed.ts`

/**
 * 06 · full · sunken · 72 · normal · high density · mobile: collapse
 *
 * A conveyor, read left to right: what the model returns, what the code throws
 * away, what a reviewer is left with. The three stages are one row because the
 * claim is about the order they happen in - stacking them into a list would
 * make three rules out of what is one pipeline.
 *
 * The middle column is narrower than its neighbours (`1fr 0.8fr 1fr`). It
 * carries prose rather than machine output, so it needs less width, and the
 * pinch is the sieve: the two wide columns are what goes in and what comes
 * out, the narrow one is what they pass through.
 *
 * The claim sits above all three rather than sticking beside them, which is
 * what 06 used to do - a sticky column and a horizontal conveyor want the
 * reader's eye in two directions at once. `rhythm.md` is updated with it.
 *
 * The colour is not decoration in either place it appears: `--color-friction`
 * is what a `medium` severity is given across the product, and
 * `--color-critical` marks the rows where a signal stops existing.
 */
export function Section06() {
  return (
    <Section id="s06" surface="sunken" padding={72} width="full">
      <Claim className="mb-l-stack">
        Probabilistic search. Deterministic publishing.
      </Claim>
      <p className="mb-l-block max-w-l-prose text-l-lead-sm text-fg-muted md:text-l-lead">
        The model surfaces hypotheses, but deterministic code decides what gets
        published. Every finding points to an exact moment in the session
        transcript.
      </p>

      <div className="grid gap-l-stack-lg *:min-w-0 md:grid-cols-[1fr_0.8fr_1fr] md:gap-l-gutter">
        <Stage ordinal="01" name="Extraction" actor="model">
          <Raw label="stage 2 · up to 20 signals per call" scroll wrap>
            {SIGNAL_HEAD}
            <span className="text-friction">{`"i": 24`}</span>
            {SIGNAL_TAIL}
          </Raw>
        </Stage>

        <Stage ordinal="02" name="Gate" actor="code">
          <Frame label="no model call from here on">
            <ul className="divide-y divide-border-subtle">
              {GATE.map(({ field, verdict, tone, text }) => (
                <li key={verdict} className="grid gap-1 px-4 py-3">
                  <p className="flex flex-wrap items-center gap-2 font-mono text-l-code-sm text-fg-strong tabular">
                    {field}
                    <span
                      className={cn(
                        "rounded-full border px-1.5 py-0.5 text-l-code-sm",
                        TONE[tone]
                      )}
                    >
                      {verdict}
                    </span>
                  </p>
                  <p className="text-l-caption leading-snug text-fg-muted">{text}</p>
                </li>
              ))}
            </ul>
          </Frame>
        </Stage>

        <Stage ordinal="03" name="Comment" actor="pull request">
          {/* GitHub's palette, not ISY's: the reader has to recognise their own
              pull request. One block, because that is what is posted - the
              trail is a `<details>` inside the note, not a second object. */}
          <div className="flex min-w-0 flex-col overflow-hidden rounded-landing border border-gh-border bg-gh-canvas">
            <div className="border-b border-gh-border-muted bg-gh-subtle px-4 py-2 font-mono text-l-code-sm text-gh-fg-muted">
              isy commented on #142
            </div>

            <div className="grid gap-1.5 px-4 py-4">
              <p className="font-mono text-l-code-sm leading-snug text-gh-fg-muted">
                <span className="font-semibold text-gh-fg">Resumed on stale context</span>
                {" · medium · 75% · "}
                <span className="rounded bg-gh-inline-code px-1.5 py-0.5 text-gh-accent">
                  prisma/seed.ts
                </span>
              </p>
              <p className="text-l-caption leading-snug text-gh-fg">
                The session paused for 1h37 after a failing test run and resumed
                straight into an edit of prisma/seed.ts, last read before the
                pause.
              </p>

              {/* The one row of the replica that really opens, because it is
                  the one the section claims can be opened. Height changes in a
                  single frame - height is layout, and layout is not animated;
                  only the caret turns. The `Prompt for AI agents` row below it
                  stays drawn, not wired: there is no prompt behind it to show. */}
              <details
                open
                className="pt-1 [&[open]_[data-caret]]:rotate-90"
              >
                <summary className="cursor-pointer list-none font-mono text-l-code-sm text-gh-fg-muted transition-colors duration-[var(--duration-base)] ease-out hover:text-gh-fg hover:duration-[var(--duration-fast)] [&::-webkit-details-marker]:hidden">
                  <span
                    aria-hidden
                    data-caret
                    className="inline-block transition-transform duration-[var(--duration-fast)] ease-out"
                  >
                    ▸
                  </span>{" "}
                  Session trail · 5 of 42 steps · 27 Aug 2026 09:52–11:41 UTC
                </summary>
                <pre className="mt-1.5 rounded-md border border-gh-border-muted bg-gh-subtle px-3 py-2 font-mono text-l-code-sm whitespace-pre text-gh-fg tabular">
                  {TRAIL_HEAD}
                  {"\n"}
                  <span className="text-friction">{TRAIL_ANCHOR}</span>
                </pre>
              </details>

              <p className="font-mono text-l-code-sm text-gh-fg-muted">
                ▸ 🤖 Prompt for AI agents
              </p>
            </div>
          </div>
        </Stage>
      </div>
    </Section>
  )
}

/** Ordinal and name in the reader's colour, the actor behind them muted. */
function Stage({
  ordinal,
  name,
  actor,
  children,
}: {
  ordinal: string
  name: string
  actor: string
  children: ReactNode
}) {
  return (
    <div className="grid content-start gap-l-stack">
      <p className="font-mono text-l-meta tracking-eyebrow">
        <span className="text-fg-strong">
          {ordinal} · {name}
        </span>
        <span className="text-fg-muted"> · {actor}</span>
      </p>
      {children}
    </div>
  )
}
