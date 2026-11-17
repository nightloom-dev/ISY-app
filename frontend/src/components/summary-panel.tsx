"use client"

import { ExternalLink } from "lucide-react"

import { cn } from "@/lib/utils"
import { relTime } from "@/lib/format"
import {
  SEVERITY_CLASS,
  SEVERITY_ICON,
  SEVERITY_LABEL,
  SEVERITY_ORDER,
  type Severity,
} from "@/lib/isy"
import { FilterToggle } from "@/components/filter-toggle"
import { FrictionIndex, type FrictionIndexProps } from "@/components/friction-index"
import { InlineMd } from "@/components/markdown"
import { Separator } from "@/components/ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

/** One insight, lifted out of the feed so the panel can list it. */
export interface Finding {
  id: string
  sessionId: string
  /** Which section it sits in - printed only when the report has several. */
  sessionIndex: number
  /** Seconds into that section, on the same clock the feed prints. */
  t: number
  severity: Severity
  body: string
  anchorId: string
}

export interface SummaryPanelProps {
  // no url: a demo pr that isn't on github, rendered without a link
  pr: { title: string; repo: string; number: number; url?: string }
  /** Null when the run reached no verdict: no band to fill, and a row of zeroes would read as clean. */
  friction: FrictionIndexProps | null
  counts: Record<Severity, number>
  activeFilters: Set<Severity>
  onToggleFilter: (s: Severity) => void
  /** Already filtered: a hidden severity has no card in the feed to jump to. */
  findings: Finding[]
  selectedId: string | null
  onSelectFinding: (finding: Finding) => void
  collapsed: boolean
}

/**
 * COMPONENTS §E - the PR passport. When the drawer opens it collapses to a
 * 56px rail (IDE pattern) so the feed keeps enough width to compare against
 * the trace.
 */
export function SummaryPanel({
  pr,
  friction,
  counts,
  activeFilters,
  onToggleFilter,
  findings,
  selectedId,
  onSelectFinding,
  collapsed,
}: SummaryPanelProps) {
  const total = SEVERITY_ORDER.reduce((sum, s) => sum + counts[s], 0)
  // Every section restarts the clock at zero, so a bare `+02:14` in a list that
  // spans several of them names no moment at all.
  const showSession = findings.some(
    (finding) => finding.sessionIndex !== findings[0]!.sessionIndex
  )

  return (
    <aside
      aria-label="Pull request summary"
      className={cn(
        "relative shrink-0 overflow-hidden border-r border-border-default bg-panel",
        "transition-[width] duration-base ease-isy",
        collapsed
          ? "w-[var(--layout-rail)]"
          : "w-[var(--layout-sidebar)]",
        // A phone has no room beside the feed: the panel is a block above it,
        // and the drawer covers the screen, so it never collapses to the rail.
        "max-md:w-full max-md:border-r-0 max-md:border-b"
      )}
    >
      {/* Expanded body. Fades out over --duration-fast, i.e. before the width
          transition finishes, so the text never squeezes. */}
      <div
        aria-hidden={collapsed}
        inert={collapsed || undefined}
        className={cn(
          "absolute inset-y-0 left-0 flex w-[var(--layout-sidebar)] flex-col gap-4 p-4 max-md:static max-md:w-full",
          "transition-opacity duration-fast ease-isy",
          collapsed ? "opacity-0" : "opacity-100"
        )}
      >
        <a
          href={pr.url}
          target="_blank"
          rel="noreferrer"
          className="group/pr flex flex-col gap-1"
        >
          <span className="flex items-center gap-1.5">
            <span className="clamp-1 font-mono text-meta text-fg-muted">
              {pr.repo}
            </span>
            <span className="shrink-0 font-mono text-meta text-fg-muted">
              #{pr.number}
            </span>
            <span className="flex-1" />
            {pr.url && (
              <ExternalLink
                aria-hidden
                className="size-2.75 shrink-0 text-fg-muted transition-[color] duration-fast ease-isy group-hover/pr:text-fg-strong"
              />
            )}
          </span>
          <span className="clamp-2 text-body text-fg-strong">{pr.title}</span>
        </a>

        <Separator />

        {friction ? (
          <>
            <FrictionIndex {...friction} />

            <Separator />

            <section className="flex shrink-0 flex-col gap-2">
              <h2 className="eyebrow text-fg-muted">Filters</h2>
              <div className="flex flex-col gap-1">
                {SEVERITY_ORDER.map((s) => (
                  <FilterToggle
                    key={s}
                    severity={s}
                    count={counts[s]}
                    active={activeFilters.has(s)}
                    onToggle={() => onToggleFilter(s)}
                  />
                ))}
              </div>
            </section>
          </>
        ) : (
          <header className="flex items-center justify-between">
            <h2 className="eyebrow text-fg-muted">Friction index</h2>
            <span className="eyebrow text-fg-muted">NO VERDICT</span>
          </header>
        )}

        {/* The map of the report. A five-hour session is five screens of rows
            between one note and the next, and the notes are what the reader
            came for - so they get an index that says what they are, not only
            where they are. */}
        {total > 0 && (
          <>
            <Separator />
            <section className="flex min-h-0 flex-1 flex-col gap-2">
              <h2 className="eyebrow shrink-0 text-fg-muted">Findings</h2>
              {findings.length === 0 ? (
                <p className="text-body text-fg-muted">Hidden by filters</p>
              ) : (
                <div className="flex min-h-0 flex-col overflow-y-auto">
                  {findings.map((finding) => (
                    <FindingLink
                      key={finding.id}
                      finding={finding}
                      showSession={showSession}
                      active={selectedId === finding.id}
                      onSelect={() => onSelectFinding(finding)}
                    />
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Collapsed rail. */}
      <div
        aria-hidden={!collapsed}
        inert={!collapsed || undefined}
        className={cn(
          "absolute inset-y-0 left-0 flex w-[var(--layout-rail)] flex-col items-center gap-4 py-4 max-md:hidden",
          "transition-opacity duration-fast ease-isy",
          collapsed ? "opacity-100 delay-[var(--duration-fast)]" : "opacity-0"
        )}
      >
        {friction &&
          SEVERITY_ORDER.map((s) => (
            <RailFilter
              key={s}
              severity={s}
              count={counts[s]}
              active={activeFilters.has(s)}
              onToggle={() => onToggleFilter(s)}
            />
          ))}
      </div>
    </aside>
  )
}

/**
 * A finding as a line in the panel: what it says first, when it happened after.
 * Clicking it is the same act as clicking the card - the drawer opens on the
 * trace - with the feed scrolled to the card as well.
 */
function FindingLink({
  finding,
  showSession,
  active,
  onSelect,
}: {
  finding: Finding
  showSession: boolean
  active: boolean
  onSelect: () => void
}) {
  const Icon = SEVERITY_ICON[finding.severity]
  const sev = SEVERITY_CLASS[finding.severity]

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active}
      className={cn(
        "flex w-full items-start gap-2 rounded-sm px-1.5 py-1 text-left",
        "transition-[background-color] duration-fast ease-isy",
        active ? "bg-selected" : "hover:bg-hover"
      )}
    >
      <Icon aria-hidden className={cn("mt-0.5 size-3 shrink-0", sev.fg)} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="clamp-2 text-body text-fg">
          <InlineMd text={finding.body} />
        </span>
        <span className="tabular font-mono text-meta text-fg-faint">
          {showSession ? `Session ${finding.sessionIndex} · ` : ""}
          {relTime(finding.t)}
        </span>
      </span>
    </button>
  )
}

function RailFilter({
  severity,
  count,
  active,
  onToggle,
}: {
  severity: Severity
  count: number
  active: boolean
  onToggle: () => void
}) {
  const Icon = SEVERITY_ICON[severity]
  const sev = SEVERITY_CLASS[severity]
  const live = count > 0
  const on = active && live

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={onToggle}
            disabled={!live}
            aria-pressed={active}
          />
        }
        className={cn(
          "flex flex-col items-center gap-1 rounded-sm px-1 py-1",
          "transition-[background-color,opacity] duration-fast ease-isy",
          "disabled:cursor-not-allowed disabled:opacity-40",
          live && "hover:bg-hover active:bg-active"
        )}
      >
        <Icon
          aria-hidden
          className={cn("size-3.5", on ? sev.fg : "text-fg-faint")}
        />
        <span
          className={cn(
            "tabular font-mono text-meta",
            on ? sev.fg : "text-fg-muted"
          )}
        >
          {count}
        </span>
      </TooltipTrigger>
      <TooltipContent side="right">{SEVERITY_LABEL[severity]}</TooltipContent>
    </Tooltip>
  )
}
