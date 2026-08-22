import Link from "next/link"

import { cn } from "@/lib/utils"
import type { AgentKind } from "@/lib/isy"
import { Separator } from "@/components/ui/separator"

export interface SystemStatusProps {
  webhook: "live" | "degraded" | "down"
  lastSyncAt: string
  connectedRepos: number
  agentsSeen: AgentKind[]
}

const DOT: Record<SystemStatusProps["webhook"], string> = {
  live: "bg-ok",
  degraded: "bg-friction animate-pulse-slow",
  down: "bg-critical",
}

/** HOMEPAGE_SPEC §2.F — the second place the one green is allowed to live. */
export function SystemStatus({
  webhook,
  lastSyncAt,
  connectedRepos,
  agentsSeen,
}: SystemStatusProps) {
  const rows: [string, string][] = [
    ["Last sync", lastSyncAt],
    ["Repositories", String(connectedRepos)],
    ["Agents seen", agentsSeen.join(", ")],
  ]

  return (
    <section className="flex flex-col gap-6">
      <Separator />
      <div className="flex flex-col gap-3">
        <h2 className="eyebrow text-fg-muted">System</h2>

        <dl className="flex flex-col">
          <div className="flex h-6 items-center gap-2">
            <span
              aria-hidden
              className={cn("size-1.5 shrink-0 rounded-full", DOT[webhook])}
            />
            <dt className="text-meta text-fg-muted">GitHub webhook</dt>
            <span className="flex-1" />
            <dd className="font-mono text-meta text-fg">{webhook}</dd>
          </div>

          {rows.map(([key, value]) => (
            <div key={key} className="flex h-6 items-center gap-2">
              <span aria-hidden className="size-1.5 shrink-0" />
              <dt className="text-meta text-fg-muted">{key}</dt>
              <span className="flex-1" />
              <dd className="tabular clamp-1 font-mono text-meta text-fg">
                {value}
              </dd>
            </div>
          ))}
        </dl>

        {webhook === "down" && (
          <p className="text-meta text-critical">
            Reports may be missing.{" "}
            <Link href="/settings" className="underline">
              Check the GitHub App installation.
            </Link>
          </p>
        )}
      </div>
    </section>
  )
}
