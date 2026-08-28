"use client"

import type { FeedItem, Severity } from "@/lib/isy"
import { FeedGroup } from "@/components/feed-group"
import { FeedNode } from "@/components/feed-node"
import { InsightCard } from "@/components/insight-card"

export interface FeedProps {
  items: FeedItem[]
  activeFilters: Set<Severity>
  selectedId: string | null
  onSelectNode: (id: string) => void
  onOpenInsight: (id: string) => void
}

/**
 * DESIGN_SYSTEM §4 — [56px time][24px rail][1fr content]. The rail runs
 * unbroken down the feed and is interrupted only by an InsightCard.
 */
export function Feed({
  items,
  activeFilters,
  selectedId,
  onSelectNode,
  onOpenInsight,
}: FeedProps) {
  if (items.length === 0) return <FeedEmpty />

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

        if (!activeFilters.has(item.severity)) return null

        return (
          <div
            key={item.id}
            className="py-3 pl-[calc(var(--layout-gutter-time)+var(--layout-gutter-rail))]"
          >
            <InsightCard
              t={item.t}
              severity={item.severity}
              body={item.body}
              selected={selectedId === item.id}
              onOpenTrace={() => onOpenInsight(item.id)}
            />
          </div>
        )
      })}
    </div>
  )
}

/** DESIGN_SYSTEM §8 — no illustration, no icon. */
export function FeedEmpty() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <div className="flex w-90 flex-col gap-2 text-center">
        <p className="text-body text-fg-muted">Nothing to analyze</p>
        <p className="text-body text-fg-muted">
          The agent took a direct path. No hidden decisions in this session.
        </p>
      </div>
    </div>
  )
}
