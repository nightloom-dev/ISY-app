"use client"

import { useState } from "react"
import Link from "next/link"
import { ChevronRight, FilePen } from "lucide-react"

import { cn } from "@/lib/utils"
import { compactDuration } from "@/lib/format"
import {
  AGENT_SHORT,
  THRESHOLD_CLASS,
  VERDICT_CLASS,
  VERDICT_HINT,
  VERDICT_LABEL,
  thresholdOf,
  type HistoryRow,
  type RunRow,
  type SessionLogRow,
} from "@/lib/isy"
import { Button } from "@/components/ui/button"
import { PRStateMark } from "@/components/pr-state-mark"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

/** Column widths live once: the header and every row read the same list. */
const COL = {
  date: "w-23",
  repo: "w-24",
  pr: "w-14",
  state: "w-3.5",
  agent: "w-8",
  verdict: "w-28",
  score: "w-11",
  time: "w-16",
  insights: "w-14",
  branch: "w-52",
}

const CELL =
  "shrink-0 font-mono text-code text-fg-faint transition-[color] duration-fast ease-isy group-hover/row:text-fg-muted"

function AgentMark({ agent }: { agent: HistoryRow["agent"] }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "tabular shrink-0 font-mono text-code",
              COL.agent,
              agent === "unknown" ? "text-fg-faint" : "text-fg-muted"
            )}
          />
        }
      >
        {AGENT_SHORT[agent]}
      </TooltipTrigger>
      <TooltipContent side="top">
        {agent === "unknown" ? "unknown agent" : agent}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * One pull request, and - once expanded - every run ISY made on it.
 *
 * The row is not a link: the chevron opens the chain and the cells lead to the
 * report, and a button inside an anchor is neither valid nor clickable.
 */
function PRRow({
  row,
  runs,
  loading,
  open,
  onToggle,
}: {
  row: HistoryRow
  runs?: RunRow[]
  loading: boolean
  open: boolean
  onToggle: () => void
}) {
  return (
    <div className="flex flex-col">
      <div
        className={cn(
          "group/row flex h-6.5 items-center gap-4 rounded-sm px-2",
          "transition-[background-color] duration-fast ease-isy hover:bg-hover"
        )}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={`Runs on #${row.number}`}
          className="flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-fg-faint transition-[color,transform] duration-fast ease-isy hover:text-fg active:bg-active"
        >
          <ChevronRight
            aria-hidden
            className={cn("size-3 transition-transform duration-fast ease-isy", open && "rotate-90")}
          />
        </button>

        <Link href={row.href} className="flex min-w-0 flex-1 items-center gap-4">
          <span className={cn("tabular", CELL, COL.date)}>{row.date}</span>
          {/* Owner is dropped: every row in one account repeats it, and the name
              is what tells the rows apart. Full `owner/name` stays in the tooltip. */}
          <span
            title={row.repo}
            className={cn("clamp-1 text-fg-muted group-hover/row:text-fg", CELL, COL.repo)}
          >
            {row.repo.slice(row.repo.indexOf("/") + 1)}
          </span>
          <span className={cn("tabular", CELL, COL.pr)}>
            #{row.number}
            {/* A chain worth opening says so, so the chevron is not a lottery. */}
            {row.runs > 1 && <span className="text-fg-faint"> ·{row.runs}</span>}
          </span>
          {/* A fixed slot, empty for open pull requests: the columns have to line
              up down the log whether or not a row carries a mark. */}
          <span className={cn("flex shrink-0 justify-center", COL.state)}>
            <PRStateMark state={row.state} />
          </span>
          <span
            className={cn(
              "clamp-1 min-w-0 flex-1 font-mono text-code text-fg-muted",
              "transition-[color] duration-fast ease-isy group-hover/row:text-fg"
            )}
          >
            {row.title}
          </span>
          <AgentMark agent={row.agent} />
          <Tooltip>
            <TooltipTrigger
              render={
                <span
                  className={cn(
                    "clamp-1 shrink-0 font-mono text-code",
                    COL.verdict,
                    VERDICT_CLASS[row.verdict] ?? "text-fg-faint"
                  )}
                />
              }
            >
              {VERDICT_LABEL[row.verdict]}
            </TooltipTrigger>
            <TooltipContent side="top">{VERDICT_HINT[row.verdict]}</TooltipContent>
          </Tooltip>
          <span
            className={cn(
              "tabular shrink-0 text-right font-mono text-code",
              COL.score,
              THRESHOLD_CLASS[thresholdOf(row.score)].fg
            )}
          >
            {row.score}
          </span>
          <span className={cn("tabular text-right", CELL, COL.time)}>
            {compactDuration(row.durationSec)}
          </span>
          <span className={cn("tabular text-right", CELL, COL.insights)}>{row.insightCount}</span>
        </Link>
      </div>

      {open && <RunChain runs={runs} loading={loading} />}
    </div>
  )
}

/**
 * The chain under an expanded row: push by push, what each run said and what
 * moved since the one before it. A finding that disappears on the next push was
 * almost always fixed - this is the only place that shows it.
 */
function RunChain({ runs, loading }: { runs?: RunRow[]; loading: boolean }) {
  if (loading || !runs) {
    return (
      <p className="py-1 pl-10 font-mono text-code text-fg-faint">
        {loading ? "loading runs…" : "no runs"}
      </p>
    )
  }

  return (
    <ol className="flex flex-col border-l border-border-subtle py-1 pl-4 ml-4">
      {runs.map((run) => (
        <li key={run.id}>
          <Link
            href={run.href}
            className={cn(
              "group/run flex h-6 items-center gap-4 rounded-sm px-2",
              "transition-[background-color] duration-fast ease-isy hover:bg-hover"
            )}
          >
            <span className={cn("tabular w-18", CELL)}>{run.at.slice(11, 16)}</span>
            <span className={cn("tabular w-18", CELL)}>{run.sha?.slice(0, 7) ?? "-"}</span>
            <span className={cn("w-16", CELL)}>{run.stage ?? "-"}</span>
            <span
              className={cn(
                "clamp-1 w-28 shrink-0 font-mono text-code",
                VERDICT_CLASS[run.verdict] ?? "text-fg-faint"
              )}
            >
              {VERDICT_LABEL[run.verdict]}
            </span>
            <span className="tabular flex-1 font-mono text-code text-fg-faint">
              {run.added > 0 && <span className="text-friction">+{run.added} new</span>}
              {run.added > 0 && run.resolved > 0 && <span> · </span>}
              {run.resolved > 0 && <span className="text-ok">−{run.resolved} resolved</span>}
              {run.added === 0 && run.resolved === 0 && <span>no change</span>}
            </span>
            <span className={cn("tabular w-14 text-right", CELL)}>{run.insightCount}</span>
          </Link>
        </li>
      ))}
    </ol>
  )
}

function PRHeader() {
  return (
    <div aria-hidden className="flex items-center gap-4 px-2 pb-1 text-fg-faint">
      <span className="w-4 shrink-0" />
      <span className={cn("eyebrow shrink-0", COL.date)}>Date</span>
      <span className={cn("eyebrow shrink-0", COL.repo)}>Repo</span>
      <span className={cn("eyebrow shrink-0", COL.pr)}>PR</span>
      {/* The state-mark column stays unlabelled: it is 14px wide and the marks
          carry their own tooltips. */}
      <span className={cn("shrink-0", COL.state)} />
      <span className="eyebrow min-w-0 flex-1">Title</span>
      <span className={cn("eyebrow shrink-0", COL.agent)}>Agent</span>
      <span className={cn("eyebrow shrink-0", COL.verdict)}>Verdict</span>
      <span className={cn("eyebrow shrink-0 text-right", COL.score)}>Score</span>
      <span className={cn("eyebrow shrink-0 text-right", COL.time)}>Time</span>
      <span className={cn("eyebrow shrink-0 text-right", COL.insights)}>Insights</span>
    </div>
  )
}

function SessionHeader() {
  return (
    <div aria-hidden className="flex items-center gap-4 px-2 pb-1 text-fg-faint">
      <span className={cn("eyebrow shrink-0", COL.date)}>Date</span>
      <span className={cn("eyebrow shrink-0", COL.repo)}>Repo</span>
      <span className={cn("eyebrow shrink-0", COL.agent)}>Agent</span>
      <span className={cn("eyebrow shrink-0", COL.branch)}>Branch</span>
      <span className="eyebrow min-w-0 flex-1">Went to</span>
      <span className={cn("eyebrow shrink-0 text-right", COL.time)}>Time</span>
    </div>
  )
}

/**
 * A session that reached no pull request is still a session. It cannot be a
 * link - there is no report to open - so the row is a plain div and says where
 * the work ended up instead.
 */
function SessionRow({ row }: { row: SessionLogRow }) {
  const cells = (
    <>
      <span className={cn("tabular", CELL, COL.date)}>{row.date}</span>
      <span
        title={row.repo}
        className={cn("clamp-1 text-fg-muted group-hover/row:text-fg", CELL, COL.repo)}
      >
        {row.repo.slice(row.repo.indexOf("/") + 1)}
      </span>
      <AgentMark agent={row.agent} />
      <span title={row.branch} className={cn("clamp-1", CELL, COL.branch)}>
        {row.branch}
      </span>
      <span className="clamp-1 min-w-0 flex-1 font-mono text-code text-fg-muted">
        {row.pr ? (
          `#${row.pr.number}`
        ) : row.hasFileEdits === false ? (
          <span className="text-fg-faint">no file edits - not analysed</span>
        ) : (
          <span className="text-fg-faint">no pull request yet</span>
        )}
      </span>
      <span className="flex w-3.5 shrink-0 justify-center">
        {row.hasFileEdits && (
          <FilePen aria-label="edited files" className="size-3 text-fg-faint" />
        )}
      </span>
      <span className={cn("tabular text-right", CELL, COL.time)}>
        {compactDuration(row.durationSec)}
      </span>
    </>
  )

  const className = cn(
    "group/row flex h-6.5 items-center gap-4 rounded-sm px-2",
    "transition-[background-color] duration-fast ease-isy",
    row.pr && "hover:bg-hover"
  )

  return row.pr ? (
    <Link href={row.pr.href} className={className}>
      {cells}
    </Link>
  ) : (
    <div className={className}>{cells}</div>
  )
}

const PAGE = 20

export interface HistoryLogProps {
  mode: "prs" | "sessions"
  rows: HistoryRow[] | SessionLogRow[]
  total: number
  /** The server holds rows this page has not fetched yet. */
  canLoadMore: boolean
  loading?: boolean
  onLoadMore: () => void
  /** Resolves the chain of runs behind one pull request, once it is asked for. */
  onLoadRuns: (repo: string, number: number) => Promise<RunRow[]>
}

export function HistoryLog({
  mode,
  rows,
  total,
  canLoadMore,
  loading = false,
  onLoadMore,
  onLoadRuns,
}: HistoryLogProps) {
  const [open, setOpen] = useState<string | null>(null)
  const [runs, setRuns] = useState<Record<string, RunRow[]>>({})
  const [pending, setPending] = useState<string | null>(null)

  const toggle = async (row: HistoryRow) => {
    const key = `${row.repo}#${row.number}`
    if (open === key) {
      setOpen(null)
      return
    }
    setOpen(key)
    if (runs[key]) return
    setPending(key)
    try {
      const chain = await onLoadRuns(row.repo, row.number)
      setRuns((held) => ({ ...held, [key]: chain }))
    } finally {
      setPending(null)
    }
  }

  if (rows.length === 0) {
    return (
      <p className="text-body text-fg-faint">
        {mode === "prs"
          ? "No runs match these filters."
          : "No sessions match these filters."}
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col">
        {mode === "prs" ? <PRHeader /> : <SessionHeader />}
        {mode === "prs"
          ? (rows as HistoryRow[]).map((row) => {
              const key = `${row.repo}#${row.number}`
              return (
                <PRRow
                  key={row.id}
                  row={row}
                  runs={runs[key]}
                  loading={pending === key}
                  open={open === key}
                  onToggle={() => void toggle(row)}
                />
              )
            })
          : (rows as SessionLogRow[]).map((row) => <SessionRow key={row.id} row={row} />)}
      </div>

      {canLoadMore ? (
        <Button variant="outline" size="row" onClick={onLoadMore} disabled={loading}>
          {loading ? "Loading…" : `Load ${PAGE} more`}
        </Button>
      ) : (
        <p className="tabular text-meta text-fg-faint">
          {rows.length} of {total}
        </p>
      )}
    </div>
  )
}
