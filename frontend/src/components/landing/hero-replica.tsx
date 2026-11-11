"use client"

import { useCallback, useMemo, useState } from "react"
import {
  ChevronDown,
  CircleHelp,
  CircleUser,
  History,
  LayoutDashboard,
  SlidersHorizontal,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { SEVERITY_ORDER, type Severity, type TranscriptMessageData } from "@/lib/isy"
import { Drawer } from "@/components/drawer"
import { Feed } from "@/components/feed"
import { IsyMark } from "@/components/isy-mark"
import { SessionDivider, SessionEndMark } from "@/components/session-divider"
import { SessionStartProvider } from "@/components/session-context"
import { SummaryPanel, type Finding } from "@/components/summary-panel"

import {
  HERO_FRICTION,
  HERO_PR,
  HERO_REPORT_SESSION,
  HERO_SESSION_ID,
} from "./hero-session"

/**
 * The hero replica: the report screen itself, at landing scale.
 *
 * It used to be a drawing - a copy of `feed-node.tsx`, `insight-card.tsx` and
 * `transcript-message.tsx` in static spans, with the drawer nailed open and
 * nothing to click. The copies drifted, which is what copies do: the rail had
 * an icon the product dropped, the feed had no groups, no repeats and no
 * absorbed counts, and the whole left third of the screen - the summary panel,
 * which is where a reader meets the pull request and the friction index - was
 * missing outright.
 *
 * So it is not a drawing any more. Everything below the frame is imported from
 * the product: `SummaryPanel`, `Feed` (and through it `FeedNode`, `FeedGroup`
 * and `InsightCard`), `SessionDivider`, `Drawer` and `TranscriptMessage`. The
 * reason the old copies existed - that a static page should not ship the
 * client machinery - went away the moment the frame had to answer the pointer:
 * a live replica is a client component either way, and the choice left was
 * between the product's components and a second implementation of them.
 *
 * The session it plays back is `hero-session.ts`. What differs from a real
 * report is the chrome the landing cannot honour: the global rail navigates
 * nowhere and the breadcrumb opens no switcher, because a hero that swallows
 * the first click into `/dashboard` is a trap rather than a demo.
 *
 * Below `md` the frame is the feed and nothing else, and a tap there selects a
 * row without opening anything: two panes of 12px mono do not survive a 375
 * viewport, and a fixed-height pane with its own scrollbar inside the first
 * screen of a page is a trap the reader has to fight past to keep reading.
 */

/**
 * The product's layout is fixed at `--layout-min` (1280px) and the landing is
 * the one responsive surface in it, so the three panes are re-scaled rather
 * than re-drawn: the tokens the imported components already read are simply
 * given landing values on the frame, per breakpoint.
 *
 * What each width can hold is what decides them. At `lg` and up all three panes
 * fit side by side, so the drawer pushes the feed exactly as it does in the
 * product. Between `md` and `lg` there is room for two, so the summary panel
 * drops out and the drawer arrives over the feed instead of beside it - a
 * drawer that pushed a 470px feed to 90px would be a worse lie than an overlay.
 * Below `md` the frame keeps the pane carrying the claim and nothing else.
 */
const SCALE = [
  "[--layout-gutter-time:40px] md:[--layout-gutter-time:56px]",
  // A flat 420px between `md` and `lg`: the drawer is an overlay there, and a
  // percentage inside a shrink-to-fit absolute box resolves against a width
  // that is itself still being computed.
  "[--layout-drawer:420px] lg:[--layout-drawer:clamp(340px,32vw,520px)]",
  "lg:[--layout-sidebar:clamp(232px,21vw,280px)]",
].join(" ")

export function HeroReplica({
  transcript,
}: {
  /** Already tokenized by `lib/highlight.ts`, as on the report page. */
  transcript: TranscriptMessageData[]
}) {
  const session = HERO_REPORT_SESSION

  const findings = useMemo<Finding[]>(
    () =>
      session.items.flatMap((item) =>
        item.type === "insight"
          ? [
              {
                id: item.id,
                sessionId: session.id,
                sessionIndex: session.index,
                t: item.t,
                severity: item.severity,
                body: item.body,
                anchorId: item.anchorId,
              },
            ]
          : []
      ),
    [session]
  )

  const counts = useMemo(() => {
    const base: Record<Severity, number> = { critical: 0, friction: 0, assumption: 0 }
    for (const finding of findings) base[finding.severity] += 1
    return base
  }, [findings])

  // The report opens on its first note, which is what the product does too
  // (`report-view.ts`) - and on a landing it is also the only way the frame
  // shows both halves of its own claim on the first frame: the sentence on the
  // left and the line it was read off on the right.
  const [selection, setSelection] = useState<Selection>(() => selectionOf(findings[0]!))
  const [activeFilters, setActiveFilters] = useState<Set<Severity>>(
    () => new Set(SEVERITY_ORDER)
  )

  const listed = useMemo(
    () => findings.filter((finding) => activeFilters.has(finding.severity)),
    [findings, activeFilters]
  )

  const toggleFilter = useCallback((s: Severity) => {
    setActiveFilters((prev) => {
      const next = new Set(prev)
      if (next.has(s)) next.delete(s)
      else next.add(s)
      return next
    })
  }, [])

  const selectNode = useCallback((id: string) => {
    setSelection((prev) =>
      prev?.id === id
        ? null
        : { kind: "node", id, sessionId: HERO_SESSION_ID, anchorId: null }
    )
  }, [])

  const openInsight = useCallback(
    (id: string) => {
      const finding = findings.find((item) => item.id === id)
      if (!finding) return
      setSelection((prev) => (prev?.id === id ? null : selectionOf(finding)))
    },
    [findings]
  )

  /** Arriving from the panel rather than from the feed. Nothing to scroll to:
   * the frame has no scroller of its own, every note is already on the page. */
  const jumpTo = useCallback((finding: Finding) => {
    setSelection(selectionOf(finding))
  }, [])

  const selectedId = selection?.id ?? null

  // n / p walk the notes, as in the product - but bound to the frame rather
  // than to the window: on a page the reader is reading, a bare letter key is
  // not ours to take.
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== "n" && e.key !== "p") return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (listed.length === 0) return
      e.preventDefault()
      const at = listed.findIndex((finding) => finding.id === selectedId)
      const to =
        e.key === "n"
          ? Math.min(at + 1, listed.length - 1)
          : at < 0
            ? listed.length - 1
            : Math.max(at - 1, 0)
      const finding = listed[to]
      if (finding) jumpTo(finding)
    },
    [listed, selectedId, jumpTo]
  )

  const open = selection !== null

  /** Set by the first pointer down inside the drawer; see the wrapper below. */
  const [scrollable, setScrollable] = useState(false)

  return (
    // The frame grows to its rows at every width. It used to be a fixed height
    // on desktop, with the feed scrolling inside it the way the panes do in the
    // product - but a scroller inside the first screen of a page is a trap the
    // reader has to fight past to keep reading, and the bar it puts on the edge
    // of the frame is the one part of the replica that is not the product.
    //
    // `isolate` keeps the drawer's `--z-drawer` inside the frame: it outranks
    // the landing's own sticky top bar, and without a stacking context of its
    // own it would paint over it on the way past.
    <div
      onKeyDown={onKeyDown}
      className={cn(
        "isolate min-w-0 overflow-hidden rounded-landing border border-border-default bg-canvas",
        SCALE
      )}
    >
      <div className="relative flex h-full min-w-0">
        <ReplicaRail />

        {/* `contents` rather than a wrapper: the panel and the drawer are flex
            children of this row, and a div around them would be the flex child
            instead. */}
        <div className="hidden lg:contents">
          <SummaryPanel
            pr={HERO_PR}
            friction={HERO_FRICTION}
            counts={counts}
            activeFilters={activeFilters}
            onToggleFilter={toggleFilter}
            findings={listed}
            selectedId={selectedId}
            onSelectFinding={jumpTo}
            collapsed={open}
          />
        </div>

        <div className="flex min-w-0 flex-1 justify-center px-3 md:px-0">
          <div className="flex w-full max-w-220 flex-col pt-4 md:pt-6">
            <ReplicaCrumbs />

            <SessionStartProvider startedAt={session.startedAt} pauses={[]}>
              {/* `session-divider.tsx` carries a full date and a model name and
                  is sized for the 1280px floor the product screens sit behind;
                  on the mobile artboard the two of them wrap the row into three
                  lines, and the hairline it centres on itself then runs through
                  the text. So the phone gets the same row with the two widest
                  parts dropped. `contents` keeps the real one a direct child of
                  the scroll column, or `sticky` would have nowhere to travel. */}
              <ReplicaSessionHead />
              <div className="hidden md:contents">
                <SessionDivider
                  index={session.index}
                  startedAt={session.startedAt}
                  durationSec={session.durationSec}
                  agent={session.agent}
                  model={session.model}
                  first
                />
              </div>
              <Feed
                items={session.items}
                activeFilters={activeFilters}
                selectedId={selectedId}
                onSelectNode={selectNode}
                onOpenInsight={openInsight}
              />
              <SessionEndMark t={session.endedAtSec} />
            </SessionStartProvider>

            <div className="h-4 shrink-0 md:h-6" />
          </div>
        </div>

        {/* Absolute below `lg`, a flex child at `lg` - `display: contents`
            generates no box, so the positioning above it simply stops applying
            once the drawer has a column of its own to sit in. `flex` is what
            gives the drawer the wrapper's height while it is absolute; at `lg`
            it stretches in the row instead.

            The transcript is the one pane in the frame that can outgrow it, so
            it is the one pane that scrolls - and only once the reader has put
            the pointer down in it. A wheel over the hero belongs to the page
            until then: a replica that eats the scroll on the way past is the
            trap the frame dropped its own scroller to avoid. */}
        <div
          onPointerDown={() => setScrollable(true)}
          className={cn(
            "absolute inset-y-0 right-0 z-[var(--z-drawer)] hidden md:flex lg:static lg:contents",
            // `overflow: scroll` is inline on the viewport (base-ui), so this
            // is one of the few places `!` is the only way to sit on top of it.
            !scrollable && "[&_[data-slot=scroll-area-viewport]]:overflow-hidden!"
          )}
        >
          <Drawer
            open={open}
            anchorId={selection?.kind === "insight" ? selection.anchorId : null}
            anchorSeverity={selection?.kind === "insight" ? selection.severity : undefined}
            focusId={selection?.kind === "node" ? selection.id : null}
            messages={transcript}
            sessionId={HERO_SESSION_ID}
            onClose={() => setSelection(null)}
          />
        </div>
      </div>
    </div>
  )
}

/** `report-view.tsx:Selection`, minus the session id it carries across sessions. */
type Selection =
  | { kind: "node"; id: string; sessionId: string; anchorId: string | null }
  | { kind: "insight"; id: string; sessionId: string; anchorId: string; severity: Severity }
  | null

const selectionOf = (finding: Finding): Selection => ({
  kind: "insight",
  id: finding.id,
  sessionId: finding.sessionId,
  anchorId: finding.anchorId,
  severity: finding.severity,
})

/**
 * `rail-nav.tsx`, without the links: the replica is a picture, not a route, and
 * a hero whose first click leaves the page for a sign-in screen is a trap. The
 * icons and the active marker are the rail's own, so the one thing it does say
 * - which screen this is - stays true.
 */
function ReplicaRail() {
  return (
    <div
      aria-hidden
      className="flex w-10 shrink-0 flex-col items-center gap-1 border-r border-border-default py-2 md:w-[var(--layout-rail-global)]"
    >
      <span className="flex h-10 w-full items-center justify-center md:h-12">
        <IsyMark className="h-4 w-auto text-fg-strong md:h-[26px]" />
      </span>

      <RailIcon icon={LayoutDashboard} active />
      <RailIcon icon={History} />

      <span className="flex-1" />

      <RailIcon icon={CircleHelp} />
      <RailIcon icon={SlidersHorizontal} />
      <RailIcon icon={CircleUser} />
    </div>
  )
}

function RailIcon({
  icon: Icon,
  active,
}: {
  icon: typeof History
  active?: boolean
}) {
  return (
    <span className="relative flex h-9 w-full items-center justify-center md:h-12">
      <span
        className={cn(
          "absolute inset-y-0 left-0 w-0.5 bg-fg-strong",
          active ? "block" : "hidden"
        )}
      />
      <span
        className={cn(
          "flex size-7 items-center justify-center rounded-sm md:size-8",
          active ? "text-fg-strong" : "text-fg-muted"
        )}
      >
        <Icon className="size-4 md:size-4.5" />
      </span>
    </span>
  )
}

/**
 * `session-divider.tsx` on the mobile artboard: the badge and the duration, and
 * the clock without the date it is already under. Not sticky - it has one
 * session to head, and a phone has no second one scrolling up behind it.
 */
function ReplicaSessionHead() {
  return (
    <div className="relative flex items-center gap-2 py-2 md:hidden">
      <span
        aria-hidden
        className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border-default"
      />
      <span className="relative flex items-center gap-2 bg-canvas pr-2">
        <span className="eyebrow rounded-sm bg-raised px-1.5 py-0.5 text-fg-strong uppercase">
          Session {HERO_REPORT_SESSION.index}
        </span>
        <span className="tabular font-mono text-meta text-fg-muted">16:58 UTC</span>
      </span>
      <span className="flex-1" />
      <span className="tabular relative bg-canvas pl-2 font-mono text-meta text-fg-muted">
        3m 52s
      </span>
    </div>
  )
}

/**
 * `breadcrumbs.tsx` at rest. The switcher behind it is a command palette bound
 * to ⌘K on the whole window, which is not a key a landing page may take, so the
 * chevron and the hint are drawn and not wired.
 */
function ReplicaCrumbs() {
  return (
    <div
      aria-hidden
      className="flex h-11 shrink-0 items-center gap-2 border-b border-border-subtle"
    >
      <span className="clamp-1 text-body text-fg-muted">{HERO_PR.repo.split("/")[1]}</span>
      <span className="text-body text-fg-faint">/</span>
      <span className="flex min-w-0 items-center gap-2">
        <span className="clamp-1 text-body text-fg-strong">
          #{HERO_PR.number} {HERO_PR.title}
        </span>
        <ChevronDown className="size-3 shrink-0 text-fg-faint" />
      </span>
      <span className="tabular ml-4 hidden shrink-0 select-none font-mono text-meta text-fg-faint md:inline">
        ⌘K
      </span>
      <span className="flex-1" />
    </div>
  )
}
