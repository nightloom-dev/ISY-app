"use client"

import { Brain } from "lucide-react"

import { cn } from "@/lib/utils"
import { relTime } from "@/lib/format"
import { KIND_ICON, type NodeKind } from "@/lib/isy"
import { useAbsoluteTime } from "@/components/session-context"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export interface FeedNodeProps {
  t: number
  kind: NodeKind
  label: string
  hasTrace: boolean
  /** The path the label shortened, shown on hover beside the absolute time. */
  path?: string
  /** Identical calls folded into this row. Shown as `×N`. */
  repeat?: number
  /** Thinking and prose folded into this row. */
  absorbed?: number
  selected: boolean
  onSelect?: () => void
}

/** COMPONENTS §A — the row the reader is meant to skim past. */
export function FeedNode({
  t,
  kind,
  label,
  hasTrace,
  path,
  repeat,
  absorbed,
  selected,
  onSelect,
}: FeedNodeProps) {
  const Icon = KIND_ICON[kind]
  const absolute = useAbsoluteTime(t)

  const row = (
    <>
      {selected && (
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 w-0.5 bg-fg-muted"
        />
      )}

      <div className="flex w-[var(--layout-gutter-time)] shrink-0 items-center justify-end">
        <time className="tabular font-mono text-meta text-fg-muted">
          {relTime(t)}
        </time>
      </div>

      <div className="relative flex w-[var(--layout-gutter-rail)] shrink-0 items-center justify-center self-stretch">
        <span
          aria-hidden
          className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border-subtle [[data-nested]_&]:bg-fg-faint"
        />
        <span className="relative flex size-4 items-center justify-center bg-canvas">
          <Icon
            aria-hidden
            className={cn(
              "size-3 transition-[color] duration-fast ease-isy",
              selected
                ? "text-fg"
                : "text-fg-faint group-hover/node:text-fg-muted"
            )}
          />
        </span>
      </div>

      <div className="flex min-w-0 flex-1 items-center gap-2 pl-2 [[data-nested]_&]:pl-8">
        <span className="clamp-2 font-mono text-code text-fg">{label}</span>
        {repeat && repeat > 1 ? (
          <span className="tabular shrink-0 font-mono text-meta text-fg-faint">
            ×{repeat}
          </span>
        ) : null}
        <AbsorbedMark n={absorbed} />
      </div>
    </>
  )

  const shell = cn(
    "group/node relative flex min-h-7 w-full items-center text-left transition-[background-color] duration-fast ease-isy",
    selected ? "bg-selected" : "hover:bg-hover",
    hasTrace ? "cursor-pointer active:bg-active" : "cursor-default"
  )

  const element = hasTrace ? (
    <button type="button" onClick={onSelect} aria-pressed={selected} />
  ) : (
    <div />
  )

  // Relative time is the only thing shown; the absolute stamp and the path the
  // label shortened live in the tooltip (DESIGN_SYSTEM §5), anchored to the row
  // so no interactive element ends up nested inside another.
  if (!absolute && !path) {
    return hasTrace ? (
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className={shell}
      >
        {row}
      </button>
    ) : (
      <div className={shell}>{row}</div>
    )
  }

  return (
    <Tooltip>
      <TooltipTrigger render={element} className={shell}>
        {row}
      </TooltipTrigger>
      <TooltipContent side="top" align="start">
        {absolute}
        {path ? (
          <span className="block font-mono text-meta text-fg-muted">{path}</span>
        ) : null}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * What a row or a group swallowed: reasoning and prose neither of which is ever
 * quoted (§11.1), so a count is everything there is to show.
 */
export function AbsorbedMark({ n = 0 }: { n?: number }) {
  if (n <= 0) return null
  return (
    <span
      className="tabular flex shrink-0 items-center gap-1 font-mono text-meta text-fg-faint"
      title={`${n} reasoning and message steps`}
    >
      <Brain aria-hidden className="size-3" />
      {n}
    </span>
  )
}
