"use client"

import { cn } from "@/lib/utils"
import { VERDICT_CLASS, VERDICT_HINT, type FeedItem, type Severity, type Verdict } from "@/lib/isy"
import { FeedGroup } from "@/components/feed-group"
import { FeedNode } from "@/components/feed-node"
import { InsightCard } from "@/components/insight-card"
import { PauseMark } from "@/components/session-divider"

export interface FeedProps {
  items: FeedItem[]
  activeFilters: Set<Severity>
  selectedId: string | null
  onSelectNode: (id: string) => void
  onOpenInsight: (id: string) => void
}

/**
 * DESIGN_SYSTEM §4 - [56px time][24px rail][1fr content]. Every row draws its
 * own share of the rail, so it runs unbroken down the whole feed.
 */
export function Feed({
  items,
  activeFilters,
  selectedId,
  onSelectNode,
  onOpenInsight,
}: FeedProps) {
  // One session of a report can be empty - a transcript that is gone, or a run
  // the budget did not reach. The empty state belongs to the page, not here.
  if (items.length === 0) return null

  return (
    <div className="flex flex-col">
      {items.map((item) => {
        if (item.type === "node") {
          return (
            <FeedNode
              key={item.id}
              t={item.t}
              kind={item.kind}
              label={item.label}
              hasTrace={item.hasTrace}
              path={item.path}
              repeat={item.repeat}
              absorbed={item.absorbed}
              selected={selectedId === item.id}
              onSelect={() => onSelectNode(item.id)}
            />
          )
        }

        if (item.type === "group") {
          return (
            <FeedGroup
              key={item.id}
              kind={item.kind}
              items={item.items}
              label={item.label}
              durationSec={item.durationSec}
              absorbed={item.absorbed}
              selectedId={selectedId}
              onSelect={onSelectNode}
            />
          )
        }

        if (item.type === "pause") {
          return (
            <PauseMark
              key={item.id}
              gapSec={item.gapSec}
              resumedAt={item.resumedAt}
              dayBreak={item.dayBreak}
            />
          )
        }

        if (!activeFilters.has(item.severity)) return null

        return (
          <InsightCard
            key={item.id}
            id={item.id}
            t={item.t}
            severity={item.severity}
            body={item.body}
            selected={selectedId === item.id}
            onOpenTrace={() => onOpenInsight(item.id)}
          />
        )
      })}
    </div>
  )
}

/** DESIGN_SYSTEM §8 - no illustration, no icon. Shown when no section has a row. */
export function FeedEmpty() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <div className="flex w-90 flex-col gap-2 text-center">
        <p className="text-body text-fg-muted">Nothing to show</p>
        <p className="text-body text-fg-muted">
          No recorded activity is available for this run.
        </p>
      </div>
    </div>
  )
}

/** Above the feed rather than instead of it: the sessions a failed run matched can still be read. */
export function FeedNoVerdict({ verdict }: { verdict: Verdict }) {
  return (
    <p role="status" className={cn("py-3 text-body", VERDICT_CLASS[verdict] ?? "text-fg-muted")}>
      {VERDICT_HINT[verdict]}
    </p>
  )
}
