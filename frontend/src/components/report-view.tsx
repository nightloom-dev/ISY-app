"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { SEVERITY_ORDER, type ReportSession, type Severity, type Verdict } from "@/lib/isy"
import type { PRSummary, TranscriptMessageData } from "@/lib/isy"
import { Breadcrumbs } from "@/components/breadcrumbs"
import { Drawer } from "@/components/drawer"
import { Feed, FeedEmpty, FeedNoVerdict } from "@/components/feed"
import { SessionDivider, SessionEndMark } from "@/components/session-divider"
import { SessionStartProvider } from "@/components/session-context"
import { capture } from "@/components/posthog"
import { SummaryPanel, type Finding } from "@/components/summary-panel"

/** `sessionId` rides along so the drawer names the session that was clicked. */
type Selection =
  | { kind: "node"; id: string; sessionId: string; anchorId: string | null }
  | { kind: "insight"; id: string; sessionId: string; anchorId: string; severity: Severity }
  | null

/** Out here so the callbacks below close over nothing. */
const selectionOf = (finding: Finding): Selection => ({
  kind: "insight",
  id: finding.id,
  sessionId: finding.sessionId,
  anchorId: finding.anchorId,
  severity: finding.severity,
})

export interface ReportViewProps {
  pr: { title: string; repo: string; number: number; url: string }
  breadcrumbRepo: string
  friction: { score: number; iterations: number; durationSec: number } | null
  noVerdict: Verdict | null
  sessions: ReportSession[]
  /** The drawer fetches its transcript by this id, the first time it opens. */
  analysisId: string
  switcherItems: PRSummary[]
  now: number
}

export function ReportView({
  pr,
  breadcrumbRepo,
  friction,
  noVerdict,
  sessions,
  analysisId,
  switcherItems,
  now,
}: ReportViewProps) {
  const [selection, setSelection] = useState<Selection>(null)
  /** `null` until the transcript has been fetched once. */
  const [transcript, setTranscript] = useState<TranscriptMessageData[] | null>(null)
  const [failed, setFailed] = useState(false)
  /** So the fetch below runs once however many things ask for it. */
  const asked = useRef(false)
  const [activeFilters, setActiveFilters] = useState<Set<Severity>>(
    () => new Set(SEVERITY_ORDER)
  )

  // Every note in the report, flat and in page order. The panel's list, the
  // counts and the n/p keys all walk this one array, so none of them can
  // disagree with the feed about what a report contains.
  const findings = useMemo<Finding[]>(
    () =>
      sessions.flatMap((session) =>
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
        )
      ),
    [sessions]
  )

  const counts = useMemo(() => {
    const base: Record<Severity, number> = {
      critical: 0,
      friction: 0,
      assumption: 0,
    }
    for (const finding of findings) base[finding.severity] += 1
    return base
  }, [findings])

  // What the report was, never what is in it: counts, a band and the agents
  // that wrote it. No title, no repository, no path - the id in the URL is
  // already a secret, and a property is a second copy of one.
  const score = friction?.score
  useEffect(() => {
    capture("report opened", {
      ...(score === undefined ? {} : { score }),
      findings: findings.length,
      sessions: sessions.length,
      agents: [...new Set(sessions.map((session) => session.agent))].sort().join(","),
    })
  }, [score, findings, sessions])

  // A filtered-out severity renders no card, so it is not a place to jump to.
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

  // Clicking the node that is already open closes the drawer (COMPONENTS §G).
  const selectNode = useCallback((id: string, sessionId: string) => {
    setSelection((prev) =>
      prev?.id === id ? null : { kind: "node", id, sessionId, anchorId: null }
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

  /** Arriving from outside the feed: show the note and put it under the eye. */
  const jumpTo = useCallback((finding: Finding) => {
    setSelection(selectionOf(finding))
    document
      .querySelector(`[data-insight-id="${finding.id}"]`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" })
  }, [])

  const selectedId = selection?.id ?? null

  // n / p walk the notes. The reader with the drawer open has no panel to click
  // - it collapsed to the rail - and reading the findings one after another is
  // the whole errand.
  useEffect(() => {
    if (listed.length === 0) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "n" && e.key !== "p") return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target?.isContentEditable) return
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      e.preventDefault()
      // Nothing selected yet: n opens the first note, p the last.
      const at = listed.findIndex((finding) => finding.id === selectedId)
      const to =
        e.key === "n"
          ? Math.min(at + 1, listed.length - 1)
          : at < 0
            ? listed.length - 1
            : Math.max(at - 1, 0)
      const finding = listed[to]
      if (finding) jumpTo(finding)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [listed, selectedId, jumpTo])

  const feedRef = useRef<HTMLDivElement>(null)

  // A long report opens on its first note rather than on the first minute of
  // setup - but only when that note is off-screen, since on a short one the
  // jump would move the page for nothing. `findings` is memoised on a prop the
  // page never changes, so this runs once.
  useEffect(() => {
    const first = findings[0]
    const port = feedRef.current
    if (!first || !port) return
    const el = document.querySelector(`[data-insight-id="${first.id}"]`)
    if (!el) return
    if (el.getBoundingClientRect().top < port.getBoundingClientRect().bottom) return
    el.scrollIntoView({ block: "center", behavior: "auto" })
  }, [findings])

  const open = selection !== null

  /**
   * The transcript, fetched once and kept: it is most of a report's bytes and a
   * reader who never opens the drawer never pays for them.
   *
   * Called on the first hint that the drawer is coming - the pointer entering
   * the feed, or focus landing in it - rather than on the click, so the round
   * trip happens while the reader is still choosing what to click. The effect
   * below is the backstop for the ways in that skip a pointer entirely.
   */
  const loadTranscript = useCallback(() => {
    if (asked.current) return
    asked.current = true
    fetch(`/pr/${encodeURIComponent(analysisId)}/transcript`)
      .then((response) => {
        if (!response.ok) throw new Error(`transcript answered ${response.status}`)
        return response.json() as Promise<{ transcript: TranscriptMessageData[] }>
      })
      .then((data) => setTranscript(data.transcript))
      .catch(() => {
        // The feed and the notes are still readable; only the evidence is not.
        setFailed(true)
      })
  }, [analysisId])

  useEffect(() => {
    if (open) loadTranscript()
  }, [open, loadTranscript])

  const empty = sessions.every((session) => session.items.length === 0)

  return (
    // One pair of handlers on the whole column, not one per row: the pointer
    // arriving anywhere in the report is the earliest honest sign that a drawer
    // is about to be opened. Below `md` the panel stacks above the feed and the
    // page scrolls as one column (`data-fluid`: see the `(app)` layout).
    <div
      data-fluid
      className="flex h-full max-md:h-auto max-md:flex-col"
      onPointerEnter={loadTranscript}
      onFocusCapture={loadTranscript}
    >
      <SummaryPanel
        pr={pr}
        friction={friction}
        counts={counts}
        activeFilters={activeFilters}
        onToggleFilter={toggleFilter}
        findings={listed}
        selectedId={selectedId}
        onSelectFinding={jumpTo}
        collapsed={open}
      />

      <div ref={feedRef} className="flex min-w-0 flex-1 justify-center overflow-y-auto pt-6 max-md:overflow-visible max-md:px-3">
        <div className="flex w-full max-w-220 flex-col">
          <Breadcrumbs
            repo={breadcrumbRepo}
            number={pr.number}
            title={pr.title}
            switcherItems={switcherItems}
            now={now}
          />
          {noVerdict ? <FeedNoVerdict verdict={noVerdict} /> : empty && <FeedEmpty />}
          {sessions.map((session, index) => (
            // Time in a section is relative to that section's start, so each
            // gets its own provider rather than the report having one clock -
            // and the pauses that clock skipped, for the absolute stamps.
            <SessionStartProvider
              key={session.id}
              startedAt={session.startedAt}
              pauses={session.items.filter((item) => item.type === "pause")}
            >
              <SessionDivider
                index={session.index}
                startedAt={session.startedAt}
                durationSec={session.durationSec}
                agent={session.agent}
                model={session.model}
                first={index === 0}
              />
              <Feed
                items={session.items}
                activeFilters={activeFilters}
                selectedId={selection?.sessionId === session.id ? selectedId : null}
                onSelectNode={(id) => selectNode(id, session.id)}
                onOpenInsight={openInsight}
              />
              <SessionEndMark t={session.endedAtSec} />
            </SessionStartProvider>
          ))}
        </div>
      </div>

      <Drawer
        open={open}
        anchorId={selection?.kind === "insight" ? selection.anchorId : null}
        anchorSeverity={
          selection?.kind === "insight" ? selection.severity : undefined
        }
        focusId={selection?.kind === "node" ? selection.id : null}
        messages={transcript ?? []}
        status={transcript ? undefined : failed ? "failed" : "pending"}
        sessionId={selection?.sessionId ?? ""}
        session={sessions.find((session) => session.id === selection?.sessionId)?.index}
        onClose={() => setSelection(null)}
      />
  </div>
  )
}
