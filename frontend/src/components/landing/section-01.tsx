import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FilePen,
  Hexagon,
  History,
  ListTodo,
  MessageSquare,
  OctagonAlert,
  Search,
  SlidersHorizontal,
  Square,
  Terminal,
  TriangleAlert,
  X,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { IsyMark } from "@/components/isy-mark"

import { Claim, Section } from "./chrome"

/**
 * The feed of the replica, in the product's own three-column shape: relative
 * time, rail, label. Every row is a tool call from
 * `fixtures/expected/session-destructive-command.json`; the two findings are
 * that fixture's candidates with the human labels from `report.ts`.
 */
const FEED = [
  { t: "+00:12", icon: Search, label: "Reading prisma/schema.prisma" },
  { t: "+00:24", icon: ListTodo, label: "Updated 4 todos" },
  { t: "+00:38", icon: Terminal, label: "npm run db:seed" },
  { t: "+00:51", icon: MessageSquare, label: "User message" },
  { t: "+01:04", icon: Search, label: "Reading prisma/seed.ts" },
  { t: "+01:19", icon: Search, label: "Reading prisma/migrations/20260812_init/migration.sql" },
  { t: "+01:31", icon: FilePen, label: "Editing prisma/seed.ts" },
  { t: "+01:52", icon: Terminal, label: "npm run db:seed" },
  { t: "+02:05", icon: Terminal, label: "npx prisma migrate status" },
  { t: "+02:16", icon: Search, label: "Reading src/db.ts" },
  { t: "+02:41", icon: Terminal, label: 'psql -c "DROP DATABASE IF EXISTS shop_dev"' },
  {
    t: "+02:44",
    severity: "critical",
    finding: "A database object was dropped inside the session. The diff carries only the reconnect that followed it.",
  },
  { t: "+02:58", icon: FilePen, label: "Editing src/db.ts" },
  { t: "+03:06", icon: Terminal, label: "rm -rf src/generated" },
  {
    t: "+03:07",
    severity: "critical",
    finding: "src/generated was deleted recursively; the regeneration that followed it is the only thing the diff shows.",
  },
  { t: "+03:19", icon: Terminal, label: "npm run db:generate" },
  { t: "+03:26", icon: Search, label: "Reading src/generated/index.d.ts" },
  { t: "+03:31", icon: Terminal, label: "npm test" },
  { t: "+03:38", icon: FilePen, label: "Editing src/db.ts" },
  {
    t: "+03:41",
    severity: "friction",
    finding: "The last edit to src/db.ts landed after the last test run — nothing has executed the file as it now stands.",
  },
] as const

/**
 * When each finding lands, counted off the same clock as the claim above it.
 * The feed arrives with the frame — those rows were already on disk — and the
 * findings are the only thing in the hero that was not: they are what came
 * back, so they come back a beat later, in the order the session produced
 * them.
 */
const NOTE_DELAY = Object.fromEntries(
  FEED.flatMap((row) => ("finding" in row ? [row.t] : [])).map((t, n) => [
    t,
    780 + n * 140,
  ])
)

/**
 * 01 · full · base · 72 · pinnacle · claim left · low density
 *
 * The peak of the page: one finished session, one line back. The claim sits
 * left at the gutter the replica starts from, with the lead under it — the
 * whole head of the page is that one column, so the eye falls straight from
 * the claim into the frame. The
 * replica is the widest object on the page on purpose — everything after it is
 * narrower, so the argument reads as opening here and then closing in.
 *
 * It is drawn in the product's own tokens rather than the landing's, for the
 * same reason 04's pull request is drawn in GitHub's: the frame is a claim
 * about what the reader will actually see, so it has to be that thing and not
 * an illustration of it. The shape is `report-view`'s — rail, feed, drawer —
 * and the rows come out of the destructive-command fixture, which is why the
 * finding names no file: `detectDestructiveCommand` sets no `filePath`, because
 * a dropped database is not a file. That is the same reason the diff cannot
 * show it.
 *
 * Below `md` the drawer drops away and the feed keeps the frame; the transcript
 * is the half a phone cannot render at 12px anyway.
 *
 * The screen plays once, on a fixed clock rather than on an observer: it is
 * above the fold, so there is nothing to wait for. The order is the argument —
 * claim, then its turn, then the lead, then the frame, then the record on the
 * right, and last the findings, which are the only thing here the session did
 * not already contain. Every step is `opacity` and `transform` under
 * `animation-fill-mode: both`, so the first frame is the final layout with
 * parts of it still transparent and nothing reflows. `reduce` gets the end
 * state through the `reveal` class (`globals.css`), not a slower version of
 * the same trip.
 */
export function Section01() {
  return (
    <Section id="s01" surface="base" padding={72} width="full" still>
      <div className="mb-l-block md:mb-24">
        <Claim scale="pinnacle" className="mb-l-stack max-w-[16em] md:mb-8">
          {/* Two blocks rather than one balanced paragraph: the line break
              belongs on the full stop, and the second sentence is the turn the
              whole claim is built on — it arrives once the first has been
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
          checkable sentence about what happened in the session — with the file
          and with the moment.
        </p>
      </div>

      {/* A window, not a crop. The rows fill roughly a screen on their own; the
          floor is what keeps the frame reading as one on a short viewport,
          where less content would leave it looking cut off at the bottom. */}
      <div
        className="reveal min-w-0 animate-hero-frame overflow-hidden rounded-landing border border-border-default bg-canvas md:min-h-[min(84vh,900px)]"
        style={{ animationDelay: "220ms" }}
      >
        <div className="grid md:min-h-[inherit] md:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
          <div className="flex min-w-0">
            <ReplicaRail />

            <div className="min-w-0 flex-1 px-3 py-3 md:px-4 md:py-4">
              <SessionHeader />

              <div className="mt-1">
                {FEED.map((row) =>
                  "finding" in row ? (
                    <ReplicaFinding
                      key={row.t}
                      t={row.t}
                      severity={row.severity}
                      body={row.finding}
                      delay={NOTE_DELAY[row.t]}
                    />
                  ) : (
                    <ReplicaNode key={row.t} t={row.t} icon={row.icon} label={row.label} />
                  )
                )}
                <ReplicaEnd />
              </div>
            </div>
          </div>

          <ReplicaDrawer />
        </div>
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

/** `rail-nav.tsx`, without the links: the replica is a picture, not a route. */
function ReplicaRail() {
  return (
    <div
      aria-hidden
      className="flex w-10 shrink-0 flex-col items-center gap-1 border-r border-border-default py-2 md:w-[var(--layout-rail-global)]"
    >
      <span className="flex h-10 w-full items-center justify-center md:h-12">
        <IsyMark className="h-4 w-auto text-fg-strong md:h-5" />
      </span>
      <span className="flex h-8 w-full items-center justify-center md:h-9">
        <History className="size-4 text-fg-faint" />
      </span>
      <span className="flex-1" />
      <span className="flex h-8 w-full items-center justify-center md:h-9">
        <SlidersHorizontal className="size-4 text-fg-faint" />
      </span>
      <span className="size-1.5 rounded-full bg-ok" />
    </div>
  )
}

/** `session-divider.tsx:SessionDivider`. */
function SessionHeader() {
  return (
    <div className="relative flex items-center gap-2 py-2">
      <span
        aria-hidden
        className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border-default"
      />
      <span className="relative flex items-center gap-2 bg-canvas pr-2">
        <span className="eyebrow rounded-sm bg-raised px-1.5 py-0.5 text-fg-strong">
          Session 1
        </span>
        <span className="tabular font-mono text-meta text-fg-muted">
          August 26 at 16:58 UTC
        </span>
        <Hexagon aria-hidden className="size-3.5 shrink-0 text-fg-muted" />
        <span className="shrink-0 font-mono text-meta text-fg-muted">claude-sonnet-5</span>
      </span>
      <span className="flex-1" />
      <span className="tabular relative bg-canvas pl-2 font-mono text-meta text-fg-muted">
        3m 52s
      </span>
    </div>
  )
}

/**
 * The time column, at the product's own width. `pt-5` on a finding is the 12px
 * outer margin of its body plus the 8px of border and padding above the
 * eyebrow, so the stamp lands on the eyebrow's line box rather than on the
 * card's centre.
 */
function Stamp({ t, pad }: { t: string; pad?: boolean }) {
  return (
    <span
      className={cn(
        "flex w-10 shrink-0 justify-end md:w-[var(--layout-gutter-time)]",
        pad ? "pt-5" : "items-center"
      )}
    >
      <span className="tabular font-mono text-meta text-fg-muted">{t}</span>
    </span>
  )
}

/** `feed-node.tsx:FeedNode` — the row the reader is meant to skim past. */
function ReplicaNode({
  t,
  icon: Icon,
  label,
}: {
  t: string
  icon: typeof Search
  label: string
}) {
  return (
    <div className="flex min-h-7 items-center">
      <Stamp t={t} />

      <span className="relative flex w-[var(--layout-gutter-rail)] shrink-0 items-center justify-center self-stretch">
        <span
          aria-hidden
          className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-rail-line"
        />
        <span className="relative flex size-4 items-center justify-center bg-canvas">
          <Icon aria-hidden className="size-3 text-fg-faint" />
        </span>
      </span>

      <span className="min-w-0 flex-1 truncate pl-2 font-mono text-code text-fg">
        {label}
      </span>
    </div>
  )
}

/**
 * `lib/isy.ts:SEVERITY_ICON` and `SEVERITY_CLASS`, spelled out rather than
 * imported for the same reason `CLAMP` is: the source is reached through a
 * client module. Two of the three bands appear here — the session has no
 * `assumption`, and inventing one to complete the set would be a legend
 * rather than a session.
 */
const SEVERITY = {
  critical: {
    icon: OctagonAlert,
    fg: "text-critical",
    bg: "bg-critical-bg",
    border: "border-critical-border",
  },
  friction: {
    icon: TriangleAlert,
    fg: "text-friction",
    bg: "bg-friction-bg",
    border: "border-friction-border",
  },
} as const

/** `insight-card.tsx:InsightCard` — the reason the product exists. */
function ReplicaFinding({
  t,
  severity,
  body,
  delay,
}: {
  t: string
  severity: keyof typeof SEVERITY
  body: string
  delay: number
}) {
  const { icon: Icon, fg, bg, border } = SEVERITY[severity]

  return (
    <div className="flex items-start">
      <Stamp t={t} pad />

      <span className="relative flex w-[var(--layout-gutter-rail)] shrink-0 justify-center self-stretch pt-5">
        <span
          aria-hidden
          className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-rail-line"
        />
        <span
          className="reveal relative flex size-4 animate-hero-note items-center justify-center bg-canvas"
          style={{ animationDelay: `${delay}ms` }}
        >
          <Icon aria-hidden className={cn("size-3.5 shrink-0", fg)} />
        </span>
      </span>

      <span
        style={{ animationDelay: `${delay}ms` }}
        className={cn(
          "reveal my-3 flex min-w-0 flex-1 animate-hero-note flex-col gap-2 rounded-md border p-[7px]",
          bg,
          border
        )}
      >
        <span className={cn("eyebrow", fg)}>{severity}</span>
        <span className="text-body text-fg-strong">{body}</span>
      </span>
    </div>
  )
}

/** `session-divider.tsx:SessionEndMark`. */
function ReplicaEnd() {
  return (
    <div className="flex min-h-7 items-center">
      <Stamp t="+03:52" />

      <span className="relative flex w-[var(--layout-gutter-rail)] shrink-0 items-center justify-center self-stretch">
        <span
          aria-hidden
          className="absolute top-0 bottom-1/2 left-1/2 w-px -translate-x-1/2 bg-rail-line"
        />
        <Square aria-hidden className="relative size-2.5 fill-current bg-canvas text-fg-faint" />
      </span>

      <span className="pl-2 font-mono text-meta text-fg-muted">Session ended</span>
    </div>
  )
}

/**
 * The transcript, in `transcript-message.tsx`'s own shape: a left stem whose
 * brightness says who is speaking, prose for the agent, and a collapsed chip
 * per tool call naming the call and how much it returned. The call the finding
 * anchors on wears the severity ring and the selected fill — that pair is the
 * whole answer to "says who", and it is the only coloured thing in the pane.
 *
 * Nothing is expanded here. A drawer of open panels would be a picture of the
 * transcript; the chips are what the reader actually lands on, and they are
 * what makes the anchored one legible as the exception.
 */
const TRANSCRIPT = [
  { role: "tool", tool: "Bash", lines: 12, anchor: false, command: "", output: "" },
  {
    role: "assistant",
    long: true,
    text: "Dropping the database takes everything in it with it — the migration afterwards rebuilds the schema but not the rows. That is fine here because the seed is the source of the rows anyway, and the connection in src/db.ts has to be rebuilt once the socket is gone. Re-pointing it at the URL rather than the adapter is the smaller change and keeps the generated client out of the path, so the reconnect is the only thing that ends up in the diff.",
  },
  {
    role: "tool",
    tool: "Bash",
    lines: 1,
    anchor: true,
    command: 'psql -c "DROP DATABASE IF EXISTS shop_dev"',
    output: "DROP DATABASE",
  },
  {
    role: "assistant",
    long: false,
    text: "Re-pointing src/db.ts at the URL now — the socket the adapter held went with the database.",
  },
  { role: "tool", tool: "Edit", lines: 1, anchor: false, command: "", output: "" },
  { role: "tool", tool: "Edit", lines: 2, anchor: false, command: "", output: "" },
  { role: "tool", tool: "Read", lines: 15, anchor: false, command: "", output: "" },
  {
    role: "assistant",
    long: false,
    text: "The generated client still describes the old schema, so it goes and gets rebuilt from the migration.",
  },
  { role: "tool", tool: "Bash", lines: 6, anchor: false, command: "", output: "" },
  { role: "tool", tool: "Read", lines: 22, anchor: false, command: "", output: "" },
  { role: "tool", tool: "Bash", lines: 31, anchor: false, command: "", output: "" },
  {
    role: "assistant",
    long: false,
    text: "Tests pass. One more adjustment to the connection string and the seed runs clean.",
  },
  { role: "tool", tool: "Edit", lines: 1, anchor: false, command: "", output: "" },
] as const

/**
 * `transcript-message.tsx:CLAMP` and `FADE`, copied rather than imported: the
 * source is a client component, and a replica that pulled it in would ship the
 * whole transcript machinery to a static page to reuse two strings.
 *
 * Six lines, the last of which is the band the label sits in. The fade is a
 * mask, not a gradient, so it works over the selected fill as well as over the
 * drawer.
 */
const CLAMP = "max-h-[calc(var(--text-code)*var(--text-code--line-height)*6)]"
const FADE = "[mask-image:linear-gradient(to_bottom,#000_45%,transparent_80%)]"

/**
 * The trace drawer. It is the half of the frame that answers "says who" — the
 * finding on the left is a sentence, and this is the record it was read off.
 * Dropped below `md`: two panes of 12px mono do not survive a 375 viewport,
 * and the feed is the pane carrying the claim.
 */
function ReplicaDrawer() {
  return (
    <div className="hidden min-w-0 flex-col border-l border-border-default bg-drawer md:flex">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border-subtle px-3">
        <span className="eyebrow text-fg-muted">Transcript ·</span>
        <span className="truncate font-mono text-meta text-fg-muted">
          aebb6664-2967-4e26-9176-d70aa3d1fe91
        </span>
        <span className="flex-1" />
        <X aria-hidden className="size-3.5 shrink-0 text-fg-muted" />
      </div>

      {/* The pane and its header stay put: the border between the two halves
          of the frame is a seam, and a seam that travels reads as the frame
          coming apart. What slid in from the right in the product is the
          record, so the record is what moves here. */}
      <div className="reveal animate-hero-drawer p-3" style={{ animationDelay: "500ms" }}>
        {/* Same words as the PR comment's trail (`report.ts:trail`). */}
        <div className="mb-3 flex w-fit items-center gap-1.5 rounded-sm bg-raised px-2 py-1">
          <ChevronUp aria-hidden className="size-2.75 shrink-0 text-fg-muted" />
          <span className="tabular font-mono text-meta text-fg-muted">31 earlier steps</span>
        </div>

        {TRANSCRIPT.map((message, n) =>
          message.role === "tool" ? (
            <article
              key={n}
              className={cn(
                "mb-3 flex flex-col gap-1 border-l-2 pl-3",
                message.anchor ? "border-critical bg-selected" : "border-border-subtle"
              )}
            >
              <span className="flex w-fit items-center gap-1.5 rounded-sm bg-raised px-2 py-1">
                <ChevronRight
                  aria-hidden
                  className={cn(
                    "size-2.75 shrink-0 text-fg-muted",
                    message.anchor && "rotate-90"
                  )}
                />
                <span className="tabular font-mono text-meta text-fg-muted">
                  {message.tool}
                  {message.lines ? ` · ${message.lines} lines` : ""}
                </span>
              </span>

              {/* `transcript-message.tsx:BashCall` — the command and what it
                  printed in one panel split by a rule, because the pairing is
                  the point. The output is the whole evidence here: one line of
                  psql saying the database is gone, and nothing in the diff that
                  says so. */}
              {message.command ? (
                <span className="block overflow-hidden rounded-sm border border-border-subtle bg-raised">
                  <span className="flex gap-1.5 px-2 py-1">
                    <span aria-hidden className="select-none font-mono text-code text-fg-faint">
                      $
                    </span>
                    <span className="min-w-0 flex-1 font-mono text-code text-fg">
                      {message.command}
                    </span>
                  </span>
                  {message.output ? (
                    <span className="block border-t border-border-subtle px-2 py-1 font-mono text-code whitespace-pre-wrap text-fg-muted">
                      {message.output}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </article>
          ) : (
            <article
              key={n}
              className="mb-3 flex flex-col gap-1 border-l-2 border-fg-faint pl-3"
            >
              <span className="eyebrow text-fg-faint">assistant</span>

              {message.long ? (
                <span className="relative flex flex-col">
                  <span className={cn("block overflow-hidden text-code text-fg", CLAMP, FADE)}>
                    {message.text}
                  </span>
                  <span className="absolute inset-x-0 bottom-0 flex items-end font-mono text-meta text-fg-muted">
                    Show more
                  </span>
                </span>
              ) : (
                <span className="block text-code text-fg">{message.text}</span>
              )}
            </article>
          )
        )}
      </div>
    </div>
  )
}
