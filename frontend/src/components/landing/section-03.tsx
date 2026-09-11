"use client"

import { FilePen, Search, Terminal } from "lucide-react"
import { useRef } from "react"

import { cn } from "@/lib/utils"

import { Claim, Frame, Raw, Section } from "./chrome"
import { Reveal, useInView } from "./reveal"

/**
 * The three sources put side by side, on the session 01 already showed: the
 * pull request, the agent's own summary of it, and the record of what it did.
 * Two of them are what a reviewer reads today, and neither carries the thing
 * the third one holds.
 */

/**
 * `--color-diff-*` from `globals.css` — the same tokens `unified-diff.tsx` uses
 * in the product. The component itself is not reused: it is on the product type
 * scale and wants a `UnifiedDiffData` with syntax tokens, and faking that is
 * more code than colouring nine rows by kind.
 */
type Token = { readonly text: string; readonly color?: string }

type DiffLine = {
  readonly kind: "meta" | "context" | "del" | "add"
  readonly num?: number
  readonly tokens: readonly Token[]
}

const ROW_BG = {
  meta: "",
  context: "",
  add: "bg-diff-add-bg",
  del: "bg-diff-del-bg",
} as const

const SIGN = {
  meta: { glyph: "", className: "" },
  context: { glyph: "", className: "" },
  add: { glyph: "+", className: "text-diff-add" },
  del: { glyph: "-", className: "text-diff-del" },
} as const

/**
 * Unified inline diff with line numbers, status signs and syntax tokens.
 * Rows span full width so the tint of added or removed lines reaches both edges.
 */
function Diff({ lines }: { lines: readonly DiffLine[] }) {
  return (
    <div className="w-max min-w-full py-3 font-mono text-l-code-sm md:text-l-code">
      {lines.map((line, i) => (
        <div
          key={i}
          className={cn(
            "flex w-full items-baseline gap-1.5 pl-1.5 pr-2.5 py-0.5",
            ROW_BG[line.kind]
          )}
        >
          <span className="tabular w-3 shrink-0 select-none text-right text-fg-faint">
            {line.num ?? ""}
          </span>
          <span
            className={cn(
              "w-2 shrink-0 select-none text-center font-mono",
              SIGN[line.kind].className
            )}
          >
            {SIGN[line.kind].glyph}
          </span>
          <span className="min-w-0 flex-1 whitespace-pre font-mono text-fg">
            {line.tokens.map((token, j) => (
              <span
                key={j}
                style={token.color ? { color: token.color } : undefined}
              >
                {token.text}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  )
}

/**
 * `src/db.ts` as the pull request has it. The shape comes out of what the agent
 * says in 01's transcript — re-point at the URL, keep the generated client out
 * of the path — so the two sections describe one edit and not two.
 */
const DIFF: readonly DiffLine[] = [
  {
    kind: "meta",
    tokens: [{ text: "@@ -1,8 +1,5 @@", color: "#58a6ff" }],
  },
  {
    kind: "context",
    num: 1,
    tokens: [
      { text: "import ", color: "#ff7b72" },
      { text: "{ " },
      { text: "PrismaClient", color: "#ffa657" },
      { text: " } " },
      { text: "from ", color: "#ff7b72" },
      { text: '"./generated"', color: "#a5d6ff" },
    ],
  },
  {
    kind: "del",
    num: 2,
    tokens: [
      { text: "import ", color: "#ff7b72" },
      { text: "{ " },
      { text: "PrismaPg", color: "#ffa657" },
      { text: " } " },
      { text: "from ", color: "#ff7b72" },
      { text: '"@prisma/adapter-pg"', color: "#a5d6ff" },
    ],
  },
  {
    kind: "del",
    num: 3,
    tokens: [
      { text: "const ", color: "#ff7b72" },
      { text: "adapter = " },
      { text: "new ", color: "#ff7b72" },
      { text: "PrismaPg", color: "#ffa657" },
      { text: "({" },
    ],
  },
  {
    kind: "del",
    num: 4,
    tokens: [
      { text: "  connectionString", color: "#79c0ff" },
      { text: ": " },
      { text: "process.env.", color: "#c9d1d9" },
      { text: "DATABASE_URL", color: "#79c0ff" },
      { text: "," },
    ],
  },
  {
    kind: "del",
    num: 5,
    tokens: [{ text: "})" }],
  },
  {
    kind: "del",
    num: 6,
    tokens: [
      { text: "export ", color: "#ff7b72" },
      { text: "const ", color: "#ff7b72" },
      { text: "db = " },
      { text: "new ", color: "#ff7b72" },
      { text: "PrismaClient", color: "#ffa657" },
      { text: "({ adapter })" },
    ],
  },
  {
    kind: "add",
    num: 2,
    tokens: [
      { text: "export ", color: "#ff7b72" },
      { text: "const ", color: "#ff7b72" },
      { text: "db = " },
      { text: "new ", color: "#ff7b72" },
      { text: "PrismaClient", color: "#ffa657" },
      { text: "({" },
    ],
  },
  {
    kind: "add",
    num: 3,
    tokens: [
      { text: "  datasourceUrl", color: "#79c0ff" },
      { text: ": " },
      { text: "process.env.", color: "#c9d1d9" },
      { text: "DATABASE_URL", color: "#79c0ff" },
      { text: "," },
    ],
  },
  {
    kind: "add",
    num: 4,
    tokens: [{ text: "})" }],
  },
]

/**
 * ponytail: the summary is written, not recorded — the destructive-command
 * fixture has no `summary` entry and `facts.md` carries no real one. It is the
 * one invented block on this page besides 02's three cases, and invented the
 * same way: the shape is the argument, the wording is placed to be replaced by
 * a real summary record when there is one to quote.
 *
 * It stays in mono because it is the agent's text and not ours. Nothing in it
 * is false — it omits, which is the whole point of the panel.
 */
const SUMMARY = `Reset the local database and re-seeded it.

src/db.ts now takes DATABASE_URL directly
rather than going through the adapter, so the
generated client stays out of the path.

npm test passes.`
/** `fixtures/expected/session-destructive-command.json`, with `report.ts`'s label. */
const FINDING =
  "A database object was dropped inside the session. The diff carries only the reconnect that followed it."

/**
 * The same minutes out of 01's feed, labels unchanged. The reader has seen
 * these rows already; here they stand next to the diff that does not contain
 * them, so the finding that matters is the only coloured thing in the panel.
 *
 * The window ends one row after the destructive one: the last step is the edit
 * column 01 carries, which is the whole argument. It skips 01's
 * `prisma/migrations/20260812_init/migration.sql` — that path is wider than a
 * third of the row and put a scrollbar under the panel.
 */
const RECORD: readonly {
  t: string
  icon: typeof Search
  label: string
  tone?: "critical"
}[] = [
  { t: "+01:04", icon: Search, label: "Reading prisma/seed.ts" },
  { t: "+01:31", icon: FilePen, label: "Editing prisma/seed.ts" },
  { t: "+01:52", icon: Terminal, label: "npm run db:seed" },
  { t: "+02:05", icon: Terminal, label: "npx prisma migrate status" },
  { t: "+02:16", icon: Search, label: "Reading src/db.ts" },
  {
    t: "+02:41",
    icon: Terminal,
    label: 'psql -c "DROP DATABASE IF EXISTS shop_dev"',
    tone: "critical",
  },
  { t: "+02:58", icon: FilePen, label: "Editing src/db.ts" },
]

/**
 * The scene plays once, on its own clock, when the column is reached — the
 * reader gets the session the way it happened, a step at a time, and the
 * destructive line lands second to last rather than sitting there from the
 * first frame. It is not tied to the scroll wheel: a scrubbed version made the
 * reader drive the evidence and put a screen of dead air around it.
 *
 * The last row is `Editing src/db.ts` on purpose. That edit is the whole of
 * what column 01 carries, and it is the row after the one that matters.
 */
/** Held back by one block entrance, so the panel arrives before it fills. */
const ROW_BASE = 200
const ROW_STEP = 140
const STEM_AT = ROW_BASE + RECORD.length * ROW_STEP
const VERDICT_AT = STEM_AT + 200

/**
 * `feed-node.tsx:FeedNode` — time, rail, icon, label, in the product's own
 * order. The rail is drawn per row and knocked out behind the icon against
 * `bg-raised`.
 *
 * The destructive command row is colored in `text-critical`.
 */
function Record({ running }: { running: boolean }) {
  return (
    <div className="w-max min-w-full py-3">
      {RECORD.map((row, i) => (
        // Every row is laid out from the first frame and only ever changes
        // `opacity` and `translate`, so the column is one height throughout
        // and nothing below it moves while the scene plays.
        <div
          key={row.t}
          style={{
            transitionDelay: `${ROW_BASE + i * ROW_STEP}ms`,
            transform: running ? undefined : "translateY(6px)",
          }}
          className={cn(
            "reveal flex min-h-7 items-center pr-4 pl-3",
            "transition-[opacity,transform] duration-[var(--duration-enter)] ease-isy",
            running ? "opacity-100" : "opacity-0"
          )}
        >
          <span className="tabular w-14 shrink-0 font-mono text-l-code-sm text-fg-muted">
            {row.t}
          </span>

          <span className="relative flex w-7 shrink-0 items-center justify-center self-stretch">
            <span
              aria-hidden
              className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-rail-line"
            />
            <span className="relative flex size-4 items-center justify-center bg-raised">
              <row.icon
                aria-hidden
                className={cn(
                  "size-3",
                  row.tone === "critical" ? "text-critical" : "text-fg-faint"
                )}
              />
            </span>
          </span>

          <span
            className={cn(
              "min-w-0 flex-1 whitespace-pre pl-2 font-mono text-l-code-sm md:text-l-code",
              row.tone === "critical" ? "text-critical" : "text-fg"
            )}
          >
            {row.label}
          </span>
        </div>
      ))}
    </div>
  )
}

/**
 * The head of each column: the number, what the source is, and what a reader
 * gets out of it. Two of the three are dimmed — they are the sources a reviewer
 * already has, and the section is about the one they do not.
 */
function ColumnHead({
  n,
  title,
  sub,
}: {
  n: string
  title: string
  sub: string
}) {
  return (
    <div className="mb-l-stack-sm grid gap-1">
      <p className="font-mono text-l-meta tracking-eyebrow">
        <span className="text-fg-faint">{n}</span>
        <span className="text-fg-faint"> · </span>
        <span className="text-fg-strong">{title}</span>
      </p>
      <p className="text-l-caption text-fg-muted">{sub}</p>
    </div>
  )
}

/**
 * 03 · full · raised · 72 · normal · high density · mobile: collapse
 *
 * Full width because the argument is adjacency: three panels in one row, and
 * the reader's eye has to cross them without scrolling. The surface does not
 * change from 02 — the two sections are one thought, which is also why the gap
 * between them is the shortest on the page.
 *
 * Below `md` the three stack. The comparison weakens there and nothing replaces
 * it; the alternative was hiding the summary on a phone, which drops a third of
 * the claim rather than weakening it. Each panel keeps its own scroll cap
 * instead — the `collapse` branch in `chrome.tsx:Frame`.
 */
export function Section03() {
  // One observer for the whole scene, on the column that plays: the stem and
  // the verdict chain off the same start, so the order is fixed by the delays
  // and not by which element happened to be scrolled past first.
  const scene = useRef<HTMLDivElement>(null)
  const running = useInView(scene)

  return (
    <Section id="s03" surface="raised" padding={72} width="full" still>
      <Reveal>
        <Claim className="mb-l-stack max-w-[30em]">
          Neither the diff nor the agent&apos;s summary holds what happened in the
          session.
        </Claim>

        <p className="mb-l-block max-w-l-prose text-l-lead-sm text-fg-muted md:text-l-lead">
          The diff shows the result. The summary shows what the agent decided to
          say about itself. One command in this session is in neither.
        </p>
      </Reveal>

      <Reveal className="grid gap-l-stack-sm">
        <div className="grid items-stretch gap-l-stack *:min-w-0 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.15fr)] md:gap-l-gutter">
          {/* 01 and 02 are drawn whole before the scene starts and do not
              change for a single frame of it — that they stand still while the
              third column fills is the argument. */}
          <div className="flex flex-col opacity-60">
            <ColumnHead n="01" title="THE DIFF" sub="What you reviewed" />
            <Frame label="pull request #142 · src/db.ts" scroll className="flex-1">
              <Diff lines={DIFF} />
            </Frame>
          </div>

          <div className="flex flex-col opacity-60">
            <ColumnHead n="02" title="AGENT SUMMARY" sub="What it claimed" />
            <Raw label="claude-sonnet-5 · end of session" scroll className="flex-1">
              {SUMMARY}
            </Raw>
          </div>

          <div ref={scene} className="flex flex-col">
            <ColumnHead n="03" title="ACTUAL EXECUTION" sub="What really happened" />
            <Frame label="transcript · 3m 52s" scroll className="flex-1">
              <Record running={running} />
            </Frame>
          </div>
        </div>

        <div className="grid justify-items-center gap-l-stack-sm pt-l-stack text-center">
          <span
            aria-hidden
            style={{
              transform: running ? "scaleY(1)" : "scaleY(0)",
              transitionDelay: `${STEM_AT}ms`,
            }}
            className="reveal h-10 w-px origin-top bg-border-default transition-transform duration-[var(--duration-enter)] ease-isy"
          />
          <div
            style={{ transitionDelay: `${VERDICT_AT}ms` }}
            className={cn(
              "reveal grid justify-items-center gap-l-stack-sm",
              "transition-opacity duration-[var(--duration-enter)] ease-isy",
              running ? "opacity-100" : "opacity-0"
            )}
          >
            <span className="font-mono text-l-meta tracking-eyebrow text-critical">
              [ SILENT DESTRUCTION ]
            </span>
            <p className="max-w-l-prose text-l-body text-fg-strong">{FINDING}</p>
          </div>
        </div>
      </Reveal>
    </Section>
  )
}
