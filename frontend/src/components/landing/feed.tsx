import { ChevronRight } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  KIND_ICON,
  SEVERITY_CLASS,
  SEVERITY_ICON,
  SEVERITY_LABEL,
  type NodeKind,
  type Severity,
} from "@/lib/isy"

/**
 * Static stand-ins for the report feed. The product's `FeedNode` / `FeedGroup`
 * carry selection, drawer wiring and session context; on the landing the rows
 * are copy, so the replicas keep the geometry and drop the machinery.
 */
export type LandingFeedRow =
  | { kind: "node"; at: string; icon: NodeKind; label: string }
  | { kind: "group"; at: string; label: string; duration: string }
  | { kind: "insight"; at: string; severity: Severity; body: string; cta?: string }

/**
 * The icon chip masks the rail behind it, so it has to be painted in the
 * surface the feed is sitting on — panel inside a bordered card, canvas inside
 * the report replica.
 */
const CHIP_SURFACE = { panel: "bg-panel", canvas: "bg-canvas" } as const

export function Feed({
  rows,
  className,
  surface = "panel",
}: {
  rows: LandingFeedRow[]
  className?: string
  surface?: keyof typeof CHIP_SURFACE
}) {
  return (
    <div className={cn("@container flex w-full flex-col gap-px", className)}>
      {rows.map((row, i) =>
        row.kind === "insight" ? (
          <FeedInsight key={i} {...row} />
        ) : (
          <FeedRow key={i} row={row} surface={surface} />
        )
      )}
    </div>
  )
}

/** 56px time gutter + 24px rail — the same two columns the product feed uses. */
function FeedRow({
  row,
  surface,
}: {
  row: Extract<LandingFeedRow, { kind: "node" | "group" }>
  surface: keyof typeof CHIP_SURFACE
}) {
  const Icon = row.kind === "group" ? ChevronRight : KIND_ICON[row.icon]

  return (
    <div className="flex h-7 w-full items-center">
      <div className="flex w-14 shrink-0 items-center justify-end">
        <time className="tabular font-mono text-l-code-sm text-fg-muted">
          {row.at}
        </time>
      </div>
      <div className="relative flex w-6 shrink-0 items-center justify-center self-stretch">
        <span
          aria-hidden
          className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border-subtle"
        />
        <span
          className={cn(
            "relative flex size-4 items-center justify-center",
            CHIP_SURFACE[surface]
          )}
        >
          <Icon aria-hidden className="size-3 text-fg-faint" />
        </span>
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-3 pl-2">
        <span
          className={cn(
            "truncate font-mono text-l-code",
            row.kind === "group" ? "text-fg-muted" : "text-fg"
          )}
        >
          {row.label}
        </span>
        {row.kind === "group" ? (
          <>
            <span className="flex-1" />
            <span className="tabular shrink-0 font-mono text-l-code-sm text-fg-muted">
              {row.duration}
            </span>
          </>
        ) : null}
      </div>
    </div>
  )
}

function FeedInsight({
  at,
  severity,
  body,
  cta,
}: Extract<LandingFeedRow, { kind: "insight" }>) {
  const Icon = SEVERITY_ICON[severity]
  const sev = SEVERITY_CLASS[severity]

  return (
    /* pl-20 = the 56px time gutter + the 24px rail, so the card starts exactly
       at the content column of the rows above it. Keyed to the feed's own
       width, not the viewport: inside the replicas the feed is 1136px wide
       even on a phone, because they scroll sideways instead of reflowing. */
    <div className="w-full py-3 pl-8 @md:pl-20">
      <div
        className={cn(
          "relative flex overflow-hidden rounded-md border",
          sev.bg,
          sev.border
        )}
      >
        <span
          aria-hidden
          className={cn("absolute inset-y-0 left-0 w-0.5", sev.line)}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-2 px-4 py-3">
          <div className="flex items-center gap-1.5">
            <Icon aria-hidden className={cn("size-3.5 shrink-0", sev.fg)} />
            <span
              className={cn(
                "text-l-code-sm font-semibold tracking-eyebrow uppercase",
                sev.fg
              )}
            >
              {SEVERITY_LABEL[severity]}
            </span>
            <span className="flex-1" />
            <time className="tabular font-mono text-l-code-sm text-fg-muted">
              {at}
            </time>
          </div>
          <p className="text-l-caption text-fg-strong">{body}</p>
          {cta ? <p className="text-l-code text-fg-muted">{cta}</p> : null}
        </div>
      </div>
    </div>
  )
}
