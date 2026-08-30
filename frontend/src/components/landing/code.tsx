import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

export type LandingDiffLine = {
  /** `fold` is the "⋯ N unchanged lines" collapse marker, not a real hunk. */
  kind: "fold" | "meta" | "context" | "add" | "del"
  text: string
}

const LINE_CLASS: Record<LandingDiffLine["kind"], string> = {
  fold: "text-fg-faint",
  meta: "text-diff-meta",
  context: "text-fg-muted",
  add: "text-diff-add bg-diff-add-bg",
  del: "text-diff-del bg-diff-del-bg",
}

/**
 * The landing's own diff renderer. `UnifiedDiff` in the product is driven by
 * shiki tokens and drawer selection; here the lines are copy, so a plain map
 * over them is the whole component.
 */
export function DiffLines({
  lines,
  className,
}: {
  lines: LandingDiffLine[]
  className?: string
}) {
  return (
    /* Code lines never wrap and never shrink; below `md` they run past the
       card, so the card scrolls rather than swallowing the end of the line.
       `min-w-max` on the track is what makes the +/− tint reach the end of the
       longest line instead of stopping at the visible edge. */
    <div className={cn("overflow-x-auto py-2", className)}>
      <div className="flex min-w-max flex-col">
        {lines.map((line, i) => (
          <div
            key={i}
            className={cn(
              "w-full px-3 font-mono text-l-code whitespace-pre md:px-3.5",
              LINE_CLASS[line.kind]
            )}
          >
            {line.text || " "}
          </div>
        ))}
      </div>
    </div>
  )
}

/** File header above a set of diff lines: path on the left, counts on the right. */
export function FileRow({ path, stat }: { path: string; stat?: string }) {
  return (
    <div className="flex w-full items-center justify-between gap-3 border-b border-border-subtle bg-hover px-3 py-2.5 md:px-3.5">
      <span className="truncate font-mono text-l-code text-fg-muted">{path}</span>
      {stat ? (
        <span className="tabular shrink-0 font-mono text-l-code-sm text-fg-faint">
          {stat}
        </span>
      ) : null}
    </div>
  )
}

/** The chrome shared by every framed replica on the page. */
export function Panel({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden rounded-landing border border-border-default bg-panel",
        className
      )}
    >
      {children}
    </div>
  )
}

export function PanelHeader({
  label,
  meta,
}: {
  label: string
  meta?: string
}) {
  return (
    <div className="flex w-full items-center justify-between gap-3 border-b border-border-subtle px-3.5 py-2.5">
      <span className="text-l-caption font-semibold text-fg-strong">{label}</span>
      {meta ? (
        <span className="tabular shrink-0 font-mono text-l-code-sm text-fg-muted">
          {meta}
        </span>
      ) : null}
    </div>
  )
}
