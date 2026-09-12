"use client"

import { cn } from "@/lib/utils"
import { duration } from "@/lib/format"
import {
  AGENT_LABEL,
  THRESHOLD_CLASS,
  type AgentStat,
  type CleanPrs,
  type SpendSummary,
} from "@/lib/isy"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-body text-fg-muted">{label}</span>
      <span className={cn("tabular font-mono text-meta", tone ?? "text-fg")}>{value}</span>
    </div>
  )
}

/**
 * What the window did — how many runs, how many of them cost nothing, how long
 * one takes. The per-run price the server still records (`costUsd`, `paid`) is
 * not printed: the reader pays a subscription, so a dollar figure per window is
 * a number they can do nothing with. `reused` stays because it is the one that
 * answers a question they do have — those runs called no model at all.
 */
export function ActivityPanel({ spend }: { spend: SpendSummary }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="eyebrow text-fg-muted">Activity</h2>
      <div className="flex flex-col gap-1">
        <Stat label="Runs" value={String(spend.runs)} />
        <Stat label="Reused" value={String(spend.reused)} />
        <Stat
          label="Median run"
          value={
            spend.medianDurationMs === null
              ? "—"
              : duration(Math.round(spend.medianDurationMs / 1000))
          }
        />
      </div>
    </section>
  )
}

const SEGMENTS = 5

/**
 * The share of pull requests ISY read and found nothing in.
 *
 * The rate a team lead quotes, and the one number on this screen that is good
 * when it is high. Only pull requests the pipeline actually judged are in the
 * denominator (`history.ts:cleanPrs`) — a crashed run and a pull request with
 * no session behind it are absences, not clean bills of health.
 */
export function CleanPrPanel({ data }: { data: CleanPrs }) {
  const rate = data.prs === 0 ? null : data.clean / data.prs
  // Same five-segment meter as the friction index, so the two read as one system.
  const filled = rate === null ? 0 : Math.ceil(rate * SEGMENTS)
  const tone = rate === null || rate < 0.4 ? "critical" : rate < 0.7 ? "friction" : "ok"

  return (
    <section className="flex flex-col gap-2">
      <header className="flex items-baseline justify-between">
        <h2 className="eyebrow text-fg-muted">Clean PR</h2>
        <span className={cn("eyebrow", THRESHOLD_CLASS[tone].fg)}>
          {rate === null ? "NO DATA" : `${Math.round(rate * 100)} %`}
        </span>
      </header>

      <div
        className="flex h-2 gap-1"
        role="meter"
        aria-label="Clean pull requests"
        aria-valuenow={rate === null ? 0 : Math.round(rate * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        {Array.from({ length: SEGMENTS }, (_, i) => (
          <span
            key={i}
            aria-hidden
            className={cn(
              "h-2 flex-1 rounded-sm",
              i < filled ? THRESHOLD_CLASS[tone].bg : "bg-fg-faint opacity-30"
            )}
          />
        ))}
      </div>

      <p className="tabular font-mono text-meta text-fg-faint">
        {data.prs === 0
          ? "No pull request in this window was analyzed."
          : `${data.clean} clean of ${data.prs} PR`}
      </p>
    </section>
  )
}

/**
 * One line per CLI, worst first.
 *
 * The comparison is `perPr`, not the raw count: the agent that wrote the most
 * pull requests would otherwise always look like the worst one. `prs` is
 * printed beside it because a ratio taken over two pull requests is not a
 * verdict, and the reader can only see that if the sample is on screen.
 */
export function AgentPanel({
  agents,
  active,
  onSelect,
}: {
  agents: AgentStat[]
  /** The agent the log is filtered to, if any. */
  active?: string
  /** Sets the log's agent filter; the active row clears it. */
  onSelect: (agent: string | undefined) => void
}) {
  const worst = Math.max(1, ...agents.map((row) => row.perPr))

  return (
    <section className="flex flex-col gap-2">
      <h2 className="eyebrow text-fg-muted">Agents</h2>

      {agents.length === 0 ? (
        <p className="text-body text-fg-muted">No agent ran in this window.</p>
      ) : (
        <div className="flex flex-col">
          {agents.map((row) => (
            <Tooltip key={row.agent}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-pressed={row.agent === active}
                    onClick={() => onSelect(row.agent === active ? undefined : row.agent)}
                  />
                }
                className={cn(
                  "group/agent relative flex h-8 w-full cursor-pointer items-center gap-2 overflow-hidden rounded-sm px-2 text-left",
                  row.agent === active && "ring-1 ring-border-default ring-inset"
                )}
              >
                <span
                  aria-hidden
                  style={{ width: `${(row.perPr / worst) * 100}%` }}
                  className="absolute inset-y-0 left-0 rounded-sm bg-friction-bg transition-[background-color] duration-fast ease-isy group-hover/agent:bg-[color-mix(in_srgb,var(--color-friction)_11%,transparent)]"
                />
                <span
                  className={cn(
                    "clamp-1 relative min-w-0 flex-1 text-left text-body transition-[color] duration-fast ease-isy group-hover/agent:text-fg-strong",
                    row.agent === "unknown" ? "text-fg-faint" : "text-fg"
                  )}
                >
                  {AGENT_LABEL[row.agent]}
                </span>
                <span className="tabular relative shrink-0 font-mono text-code text-fg-muted">
                  {row.perPr.toFixed(1)} / PR
                </span>
              </TooltipTrigger>
              <TooltipContent side="left">
                {row.signals} {row.signals === 1 ? "signal" : "signals"} across {row.prs}{" "}
                {row.prs === 1 ? "pull request" : "pull requests"} ·{" "}
                {row.agent === active ? "click to clear" : "click to filter"}
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
      )}
    </section>
  )
}
