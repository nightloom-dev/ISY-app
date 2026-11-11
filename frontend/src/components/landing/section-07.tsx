import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

import { Caption, Claim, Provenance, Raw, Section, Split } from "./chrome"

/**
 * The header of a comparison box: which side it is, and what that side is in
 * the pipeline. It lives inside the frame rather than above it - a caption over
 * a labelled box is two headers for one thing, and the reader pairs the wrong
 * halves across the gutter.
 */
function BoxLabel({ side, of, tone }: { side: string; of: string; tone?: "critical" }) {
  return (
    <>
      <span
        className={cn(
          "font-semibold uppercase tracking-eyebrow",
          tone === "critical" ? "text-critical" : "text-fg-strong"
        )}
      >
        {side}
      </span>
      <span className="uppercase tracking-eyebrow">{of}</span>
    </>
  )
}

/**
 * A secret still in the clear, on the developer's disk. Friction is not a
 * decorative colour here: it is what the product gives a `medium` signal, so
 * the reader meets "this is a problem" in the same hue as everywhere else.
 */
function Exposed({ children }: { children: ReactNode }) {
  return <span className="rounded-sm bg-friction-bg text-friction">{children}</span>
}

/**
 * The placeholder that took its place - drawn as a stamp rather than as more
 * text, because that is the whole point of the right-hand box: something was
 * physically hammered over the value, not reworded.
 */
function Stamp({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-sm border border-border-strong bg-selected px-1 text-fg-strong">
      {children}
    </span>
  )
}

const KEY = "sk-proj-0000EXAMPLE0000"
const DB = "postgres://app:s3cr3t@db/shop_dev"
const ROOT = "/home/alice/shop"

/** What stage 2 is handed in place of a `Read`: the file, never its contents. */
const READ = `{"tool":"Read","file":"src/db.ts","lines":8}`

/**
 * The redaction summary the CLI builds while it rewrites - one counter per rule
 * that fired, and their sum. Synthetic counts, real fields.
 */
const SUMMARY = `RedactionSummary { counts: { openai_key: 1, dotenv: 2, path: 7 }, replacements: 10 }`

/**
 * 07 · split · base · 72 · normal · low density · mobile: stack
 *
 * Surface changes back to base: 06 earned trust in the finding, this section
 * has to earn it in the machine. Two columns, because the whole claim is a
 * comparison and a comparison needs both halves visible at once.
 *
 * Both boxes hold the same three transcript records, in the same order, with
 * the same keys - only the values move. They are pretty-printed rather than
 * left as the one-line JSONL the CLI writes: a hundred-character record turns
 * the comparison into two boxes the reader has to scroll sideways, one at a
 * time, which is the one thing a side-by-side cannot survive.
 *
 * The secrets are synthetic: a real one has no business in a fixture, let
 * alone on a marketing page. The three records are from the session 01 shows,
 * so the file being read is the one the page has been following since the
 * hero - the redaction is done to the reader's own story, not to a sample.
 */
export function Section07() {
  return (
    <Section id="s07" surface="base" padding={72} width="split">
      <Claim className="mb-l-stack">Redacted on your machine. Before upload.</Claim>
      <p className="mb-l-block max-w-l-prose text-l-lead-sm text-fg-muted md:text-l-lead">
        API keys, database URLs and absolute paths are rewritten by the local CLI.
        The server only ever receives the placeholder.
      </p>

      <Split>
        <div className="grid content-start gap-l-stack">
          <Raw
            label={<BoxLabel side="● Before" of="local transcript" tone="critical" />}
            scroll
          >
            {`{\n  "tool": "Bash",\n  "command": "OPENAI_API_KEY=`}
            <Exposed>{KEY}</Exposed>
            {` npm run seed"\n}\n{\n  "tool": "Read",\n  "file": "`}
            <Exposed>{`${ROOT}/src/db.ts`}</Exposed>
            {`"\n}\n{\n  "tool": "Read",\n  "file": "`}
            <Exposed>{`${ROOT}/.env`}</Exposed>
            {`",\n  "content": "DATABASE_URL=`}
            <Exposed>{DB}</Exposed>
            {`"\n}`}
          </Raw>
        </div>

        <div className="grid content-start gap-l-stack">
          <Raw label={<BoxLabel side="After redaction" of="payload to server" />} scroll>
            {`{\n  "tool": "Bash",\n  "command": "OPENAI_API_KEY=`}
            <Stamp>[ISY_REDACTED:openai_key]</Stamp>
            {` npm run seed"\n}\n{\n  "tool": "Read",\n  "file": "`}
            <span className="text-fg-strong">src/db.ts</span>
            {`"\n}\n{\n  "tool": "Read",\n  "file": "`}
            <span className="text-fg-strong">.env</span>
            {`",\n  "content": "`}
            <Stamp>[ISY_REDACTED:dotenv]</Stamp>
            {`"\n}`}
          </Raw>
        </div>
      </Split>

      <Caption className="mt-l-stack max-w-l-prose">
        The prompts travel with the transcript and never come back out of it:
        quoting them, or the agent&apos;s thinking, is what rule 1 of the analysis
        prompt forbids.
      </Caption>

      <div className="mt-l-stack-lg grid gap-l-stack-lg md:grid-cols-2 md:gap-l-gutter">
        <div className="grid content-start gap-l-stack-sm">
          <p className="text-l-caption font-semibold text-fg-strong">
            A Read is a path and a count
          </p>
          <Caption>
            The body a read returned is dropped before the model sees the session -
            what survives is where the file was and how long it is.
          </Caption>
          <Provenance>{READ}</Provenance>
        </div>
        <div className="grid content-start gap-l-stack-sm">
          <p className="text-l-caption font-semibold text-fg-strong">
            Every cut is counted
          </p>
          <Caption>
            Each rule that fired leaves a counter behind, so what was removed is a
            number rather than a promise.
          </Caption>
          <Provenance>{SUMMARY}</Provenance>
        </div>
      </div>
    </Section>
  )
}
