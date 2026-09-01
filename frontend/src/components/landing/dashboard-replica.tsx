import { Brain, ChevronDown, Hexagon, History, OctagonAlert, SquareDot } from "lucide-react"

import { cn } from "@/lib/utils"
import { SEVERITY_CLASS, type Severity } from "@/lib/isy"

/** Threshold bands, same split the product uses: 1–4 clean, 5–7 friction, 8–10 critical. */
function scoreClass(score: number) {
  if (score >= 8) return "text-critical"
  if (score >= 5) return "text-friction"
  return "text-ok"
}

const LOGBOOK = [
  { date: "2026-08-19", repo: "cascade-rpc", number: "#138", title: "Fix WS reconnect backoff", score: 3, time: "4m12s", insights: 3 },
  { date: "2026-08-18", repo: "cascade-rpc", number: "#136", title: "Add Prometheus exporter", score: 7, time: "11m03s", insights: 8 },
  { date: "2026-08-18", repo: "isy-web", number: "#22", title: "Migrate to Tailwind v4", score: 2, time: "2m47s", insights: 1 },
  { date: "2026-08-17", repo: "cascade-rpc", number: "#134", title: "Drop legacy retry path", score: 9, time: "6m30s", insights: 5 },
  { date: "2026-08-15", repo: "isy-web", number: "#19", title: "Extract diff renderer", score: 5, time: "3m58s", insights: 2 },
]

const HOT_SPOTS: { path: string; count: number; dominant: Severity }[] = [
  { path: "routes/auth.py", count: 5, dominant: "critical" },
  { path: "src/proxy/pool.rs", count: 3, dominant: "friction" },
  { path: "lib/quota.ts", count: 2, dominant: "assumption" },
]

const SYSTEM = [
  { key: "GitHub webhook", value: "live", dot: true },
  { key: "Last sync", value: "2m ago" },
  { key: "Repositories", value: "3" },
  { key: "Agents seen", value: "claude-code, codex-cli" },
]

/** A still of the triage page — see the note on `ReportReplica`. */
export function DashboardReplica() {
  return (
    <div className="h-[800px] w-[1136px] overflow-hidden rounded-landing border border-border-default bg-panel md:w-full">
      <div className="flex h-full bg-canvas">
        <div className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-border-default py-2">
          <span className="flex h-12 w-full items-center justify-center">
            <SquareDot aria-hidden className="size-5 text-fg-strong" />
          </span>
          <span className="flex h-12 w-full items-center justify-center">
            <History aria-hidden className="size-4.5 text-fg-muted" />
          </span>
          <span className="flex-1" />
          <span className="flex h-12 w-full items-center justify-center">
            <span aria-hidden className="size-1.5 rounded-full bg-ok" />
          </span>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-6 overflow-hidden px-8 py-6">
          <div className="flex items-center">
            <h4 className="text-[20px]/[24px] font-semibold tracking-[-0.02em] text-fg-strong">
              Triage
            </h4>
            <span className="flex-1" />
            <span className="flex h-7 items-center gap-2 rounded-sm border border-border-subtle px-2.5 text-l-caption text-fg-muted">
              All repositories
              <ChevronDown aria-hidden className="size-3" />
            </span>
          </div>

          <section className="flex flex-col gap-3">
            <SectionLabel word="Active" count="3" />
            <ActivePR
              severity="critical"
              score="8"
              threshold="Critical"
              agent="claude-code"
              repo="cascade-rpc"
              number="#142"
              branch="auth-refactoring"
              age="2h"
              title="Add token-bucket rate limiter to the proxy layer"
            />
            <PendingPR
              score="6"
              scoreClassName="text-friction"
              agent="codex-cli"
              repo="cascade-rpc"
              number="#145"
              branch="perf/pool-warmup"
              age="12m"
              status="Re-analyzing · new commit"
              cta="Review previous run →"
            />
            <PendingPR
              score="──"
              scoreClassName="text-fg-faint"
              agent="claude-code"
              repo="cascade-rpc"
              number="#147"
              branch="fix/ws-backoff"
              age="now"
              status="Analyzing session"
            />
          </section>

          <section className="flex flex-col gap-3">
            <SectionLabel word="History" count="45 closed" />
            <span aria-hidden className="h-px w-full bg-border-subtle" />
            <div className="flex flex-col">
              {LOGBOOK.map((row) => (
                <div
                  key={row.number + row.repo}
                  className="flex h-[26px] items-center gap-2.5 px-2 font-mono text-l-code"
                >
                  <span className="w-[76px] shrink-0 text-fg-faint">{row.date}</span>
                  <span className="w-[90px] shrink-0 text-fg-muted">{row.repo}</span>
                  <span className="w-[38px] shrink-0 text-fg-faint">{row.number}</span>
                  <span className="flex-1 truncate text-fg-muted">{row.title}</span>
                  <span className={cn("tabular w-6 shrink-0 text-right", scoreClass(row.score))}>
                    {row.score}
                  </span>
                  <span className="tabular w-11 shrink-0 text-right text-fg-faint">
                    {row.time}
                  </span>
                  <span className="tabular w-6 shrink-0 text-right text-fg-faint">
                    {row.insights}
                  </span>
                </div>
              ))}
            </div>
            <span className="text-l-caption text-fg-muted">Load more</span>
          </section>
        </div>

        <aside className="hidden w-[403px] shrink-0 flex-col gap-6 border-l border-border-default px-5 py-6 xl:flex">
          <div className="flex flex-col gap-3">
            <div className="flex items-center">
              <span className="text-l-code-sm font-semibold tracking-eyebrow text-fg-muted uppercase">
                Hot spots
              </span>
              <span className="flex-1" />
              <span className="font-mono text-l-code-sm text-fg-muted">7d</span>
            </div>
            <div className="flex flex-col">
              {HOT_SPOTS.map((spot) => (
                <div
                  key={spot.path}
                  className="relative flex h-8 items-center gap-2 overflow-hidden rounded-sm px-2"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "absolute inset-y-0 left-0 rounded-sm",
                      SEVERITY_CLASS[spot.dominant].bg
                    )}
                    style={{ width: `${(spot.count / HOT_SPOTS[0].count) * 100}%` }}
                  />
                  <span className="relative flex-1 truncate font-mono text-l-code text-fg">
                    {spot.path}
                  </span>
                  <span
                    className={cn(
                      "tabular relative w-8 shrink-0 text-right font-mono text-l-code",
                      SEVERITY_CLASS[spot.dominant].fg
                    )}
                  >
                    {spot.count}
                  </span>
                </div>
              ))}
            </div>
            <span className="text-l-caption text-fg-muted">
              Based on 12 sessions this week.
            </span>
          </div>

          <div className="flex flex-col gap-3 border-t border-border-subtle pt-6">
            <span className="text-l-code-sm font-semibold tracking-eyebrow text-fg-muted uppercase">
              System
            </span>
            {SYSTEM.map((row) => (
              <div key={row.key} className="flex items-center gap-2 text-l-caption">
                <span className="flex w-2 shrink-0 justify-center">
                  {row.dot ? (
                    <span aria-hidden className="size-1.5 rounded-full bg-ok" />
                  ) : null}
                </span>
                <span className="text-fg-muted">{row.key}</span>
                <span className="flex-1" />
                <span className="truncate text-fg">{row.value}</span>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  )
}

function SectionLabel({ word, count }: { word: string; count: string }) {
  return (
    <div className="flex items-center gap-1.5 text-l-code-sm">
      <span className="font-semibold tracking-eyebrow text-fg-muted uppercase">
        {word}
      </span>
      <span className="text-fg-faint">·</span>
      <span className="tabular font-mono text-fg-muted">{count}</span>
    </div>
  )
}

function CardMeta({
  agent,
  repo,
  number,
  branch,
  age,
}: {
  agent: string
  repo: string
  number: string
  branch: string
  age: string
}) {
  return (
    <div className="flex w-full items-center gap-2">
      <Hexagon aria-hidden className="size-3.5 shrink-0 text-fg-muted" />
      <span className="font-mono text-l-code-sm text-fg-muted">{agent}</span>
      <span className="text-l-caption text-fg">{repo}</span>
      <span className="text-l-caption text-fg-muted">{number}</span>
      <span className="rounded-sm bg-raised px-1.5 py-px font-mono text-l-code-sm text-fg-muted">
        {branch}
      </span>
      <span className="flex-1" />
      <span className="shrink-0 text-l-code-sm text-fg-muted">{age}</span>
    </div>
  )
}

function ActivePR({
  severity,
  score,
  threshold,
  title,
  ...meta
}: {
  severity: Severity
  score: string
  threshold: string
  title: string
  agent: string
  repo: string
  number: string
  branch: string
  age: string
}) {
  const sev = SEVERITY_CLASS[severity]

  return (
    <article className="flex w-full overflow-hidden rounded-md border border-border-default bg-panel">
      <span aria-hidden className={cn("w-0.5 shrink-0", sev.line)} />
      <div className="flex min-w-0 flex-1 flex-col gap-3 px-5 py-4">
        <div className="flex gap-4">
          <div className="flex w-16 shrink-0 flex-col gap-1">
            <span className={cn("tabular font-mono text-[20px]/[24px]", sev.fg)}>
              {score}
            </span>
            <span className="tabular font-mono text-l-code-sm text-fg-faint">
              /10
            </span>
            <span
              className={cn(
                "text-l-code-sm font-semibold tracking-eyebrow uppercase",
                sev.fg
              )}
            >
              {threshold}
            </span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <CardMeta {...meta} />
            <p className="text-l-caption text-fg-strong">{title}</p>
          </div>
        </div>

        <span aria-hidden className="h-px w-full bg-border-subtle" />

        <div className="flex items-center">
          <div className="flex items-center gap-3">
            <Badge Icon={OctagonAlert} count="1" label="Critical" severity="critical" />
            <Badge Icon={Brain} count="2" label="Assumptions" severity="assumption" />
          </div>
          <span className="flex-1" />
          <span className="text-l-caption text-fg-muted">Review insights →</span>
        </div>
      </div>
    </article>
  )
}

function PendingPR({
  score,
  scoreClassName,
  status,
  cta,
  ...meta
}: {
  score: string
  scoreClassName: string
  status: string
  cta?: string
  agent: string
  repo: string
  number: string
  branch: string
  age: string
}) {
  return (
    <article className="flex w-full overflow-hidden rounded-md border border-border-subtle bg-panel">
      <span aria-hidden className="w-0.5 shrink-0 bg-border-subtle" />
      <div className="flex min-w-0 flex-1 flex-col gap-3 px-5 py-4">
        <div className="flex gap-4">
          <div className="flex w-16 shrink-0 flex-col gap-1 opacity-40">
            <span className={cn("tabular font-mono text-[20px]/[24px]", scoreClassName)}>
              {score}
            </span>
            <span className="tabular font-mono text-l-code-sm text-fg-faint">
              /10
            </span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <CardMeta {...meta} />
            <div className="flex items-center gap-2">
              <span
                aria-hidden
                className="size-1.5 shrink-0 animate-pulse-slow rounded-full bg-fg-muted"
              />
              <span className="text-l-caption text-fg-muted">{status}</span>
            </div>
          </div>
        </div>

        <div className="flex items-end gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <span aria-hidden className="skeleton-line w-full" />
            <span aria-hidden className="skeleton-line w-2/3" />
          </div>
          {cta ? (
            <span className="shrink-0 text-l-caption text-fg-faint">{cta}</span>
          ) : null}
        </div>
      </div>
    </article>
  )
}

function Badge({
  Icon,
  count,
  label,
  severity,
}: {
  Icon: typeof OctagonAlert
  count: string
  label: string
  severity: Severity
}) {
  const sev = SEVERITY_CLASS[severity]
  return (
    <span className="flex items-center gap-1">
      <Icon aria-hidden className={cn("size-3", sev.fg)} />
      <span className={cn("tabular font-mono text-l-code-sm", sev.fg)}>
        {count}
      </span>
      <span
        className={cn(
          "text-l-code-sm font-semibold tracking-eyebrow uppercase opacity-80",
          sev.fg
        )}
      >
        {label}
      </span>
    </span>
  )
}
