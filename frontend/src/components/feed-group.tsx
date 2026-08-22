"use client"

import { ChevronRight } from "lucide-react"

import { cn } from "@/lib/utils"
import { duration, relTime } from "@/lib/format"
import { KIND_PLURAL, type FeedNodeData, type NodeKind } from "@/lib/isy"
import { FeedNode } from "@/components/feed-node"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"

export interface FeedGroupProps {
  kind: NodeKind
  items: FeedNodeData[]
  defaultOpen?: boolean
  /** Wall-clock span of the run; falls back to last.t - first.t. */
  durationSec?: number
  /** Plumbing for the nested FeedNodes; the group itself is never selectable. */
  selectedId?: string | null
  onSelect?: (id: string) => void
}

/** COMPONENTS §B — collapses a run of >= 4 same-kind nodes with no insight between. */
export function FeedGroup({
  kind,
  items,
  defaultOpen = false,
  durationSec,
  selectedId,
  onSelect,
}: FeedGroupProps) {
  if (items.length === 0) return null

  const first = items[0]
  const last = items[items.length - 1]

  return (
    <Collapsible defaultOpen={defaultOpen} className="flex flex-col">
      <CollapsibleTrigger
        className={cn(
          "group/group relative flex min-h-7 w-full cursor-pointer items-center text-left",
          "transition-[background-color] duration-fast ease-isy hover:bg-raised active:bg-active"
        )}
      >
        <div className="flex w-[var(--layout-gutter-time)] shrink-0 items-center justify-end">
          <time className="tabular font-mono text-meta text-fg-muted">
            {relTime(first.t)}
          </time>
        </div>

        <div className="relative flex w-[var(--layout-gutter-rail)] shrink-0 items-center justify-center self-stretch">
          <span
            aria-hidden
            className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border-subtle"
          />
          <span className="relative flex size-4 items-center justify-center bg-canvas">
            <ChevronRight
              aria-hidden
              className="size-3 text-fg-faint transition-transform duration-base ease-isy group-data-[panel-open]/group:rotate-90"
            />
          </span>
        </div>

        <div className="flex min-w-0 flex-1 items-center justify-between gap-2 pl-2">
          <span className="clamp-1 font-mono text-code text-fg-muted">
            {items.length} {KIND_PLURAL[kind]}
          </span>
          <span className="tabular shrink-0 font-mono text-meta text-fg-muted">
            {duration(durationSec ?? last.t - first.t)}
          </span>
        </div>
      </CollapsibleTrigger>

      <CollapsibleContent
        data-nested=""
        className="h-[var(--collapsible-panel-height)] overflow-hidden transition-[height] duration-base ease-isy data-ending-style:h-0 data-starting-style:h-0"
      >
        <div className="flex flex-col">
          {items.map((item) => (
            <FeedNode
              key={item.id}
              t={item.t}
              kind={item.kind}
              label={item.label}
              hasTrace={item.hasTrace}
              selected={selectedId === item.id}
              onSelect={onSelect ? () => onSelect(item.id) : undefined}
            />
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
