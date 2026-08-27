import Link from "next/link"
import { Hexagon } from "lucide-react"

import { cn } from "@/lib/utils"
import { absolute, age } from "@/lib/format"
import {
  SEVERITY_ORDER,
  THRESHOLD_CLASS,
  thresholdOf,
  type AgentKind,
  type PRState,
  type Severity,
} from "@/lib/isy"
import { InsightBadge } from "@/components/insight-badge"
import { PRStateMark } from "@/components/pr-state-mark"
import { ScoreBlock } from "@/components/score-block"
import { Separator } from "@/components/ui/separator"

export interface WidePRCardProps {
  score: number | null
  /** How far the analysis got. Orthogonal to `state`, which is where the PR is. */
  status: "ready" | "pending" | "reanalyzing"
  state: PRState
  agent: AgentKind
  repo: string
  number: number
  branch: string
  title: string
  updatedAt: string
  counts: Partial<Record<Severity, number>>
  href: string
  now: number
}

/** HOMEPAGE_SPEC §2.C — the main component of the triage screen. */
export function WidePRCard({
  score,
  status,
  state,
  agent,
  repo,
  number,
  branch,
  title,
  updatedAt,
  counts,
  href,
  now,
}: WidePRCardProps) {
  const analysed = status === "ready"
  const clickable = status !== "pending"
  const threshold = analysed && score !== null ? thresholdOf(score) : null

  const badges = SEVERITY_ORDER.filter((s) => (counts[s] ?? 0) > 0)

  const content = (
    <>
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 left-0 w-0.5",
          threshold ? THRESHOLD_CLASS[threshold].line : "bg-border-subtle"
        )}
      />

      <span className="flex flex-col gap-3 px-5 py-4">
        <span className="flex gap-4">
          <ScoreBlock
            score={status === "pending" ? null : score}
            showThreshold={analysed}
            className={cn(status === "reanalyzing" && "opacity-40")}
            title={
              status === "reanalyzing"
                ? "Result from the previous commit"
                : undefined
            }
          />

          <span className="flex min-w-0 flex-1 flex-col gap-2">
            <span className="flex items-center gap-2">
              <Hexagon
                aria-hidden
                className={cn(
                  "size-3.5 shrink-0",
                  agent === "unknown" ? "text-fg-faint" : "text-fg-muted"
                )}
              />
              <span
                className={cn(
                  "shrink-0 font-mono text-meta",
                  agent === "unknown" ? "text-fg-faint" : "text-fg-muted"
                )}
              >
                {agent === "unknown" ? "unknown agent" : agent}
              </span>
              <span className="clamp-1 text-body text-fg">{repo}</span>
              <span className="tabular shrink-0 text-body text-fg-muted">
                #{number}
              </span>
              <span className="shrink-0 rounded-sm bg-raised px-1.5 py-px">
                <span className="font-mono text-meta text-fg-muted">
                  {branch}
                </span>
              </span>
              <PRStateMark state={state} withLabel />
              <span className="flex-1" />
              <time
                title={absolute(updatedAt)}
                className="tabular shrink-0 text-meta text-fg-muted"
              >
                {age(updatedAt, now)}
              </time>
            </span>

            <span className="clamp-1 text-body text-fg-strong">{title}</span>

            {!analysed && (
              <span className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="size-1.5 shrink-0 animate-pulse-slow rounded-full bg-fg-muted"
                />
                <span className="text-body text-fg-muted">
                  {status === "pending"
                    ? "Analyzing session"
                    : "Re-analyzing · new commit"}
                </span>
              </span>
            )}
          </span>
        </span>

        {analysed && <Separator />}

        {analysed ? (
          <span className="flex items-center">
            <span className="flex items-center gap-3">
              {badges.length > 0 ? (
                badges.map((s) => (
                  <InsightBadge key={s} severity={s} count={counts[s] ?? 0} />
                ))
              ) : (
                <span className="text-meta text-fg-muted">
                  No hidden decisions
                </span>
              )}
            </span>
            <span className="flex-1" />
            <span className="flex items-center gap-1 text-body text-fg-muted transition-[color] duration-fast ease-isy group-hover/card:text-fg-strong">
              Review insights
              <span
                aria-hidden
                className="transition-transform duration-fast ease-isy group-hover/card:translate-x-0.5"
              >
                →
              </span>
            </span>
          </span>
        ) : (
          <span className="flex items-center gap-4">
            <span className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="skeleton-line block w-3/4" />
              <span className="skeleton-line block w-1/2" />
            </span>
            {status === "reanalyzing" && (
              <span className="flex shrink-0 items-center gap-1 text-body text-fg-faint">
                Review previous run
                <span aria-hidden>→</span>
              </span>
            )}
          </span>
        )}
      </span>
    </>
  )

  const shell = cn(
    "group/card relative block overflow-hidden rounded-md border bg-panel",
    "transition-[background-color,border-color] duration-fast ease-isy",
    analysed
      ? "border-border-default hover:border-border-strong hover:bg-hover active:bg-active"
      : "border-border-subtle",
    status === "reanalyzing" && "hover:border-border-default hover:bg-hover",
    clickable ? "cursor-pointer" : "cursor-default"
  )

  if (!clickable) {
    return <div className={shell}>{content}</div>
  }

  return (
    <Link href={href} className={shell}>
      {content}
    </Link>
  )
}
