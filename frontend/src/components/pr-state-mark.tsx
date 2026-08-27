import { GitMerge, GitPullRequestClosed } from "lucide-react"

import { cn } from "@/lib/utils"
import type { PRState } from "@/lib/isy"

const MARK = {
  merged: { icon: GitMerge, label: "merged" },
  closed: { icon: GitPullRequestClosed, label: "closed" },
} as const

/**
 * Marks a pull request that is no longer open. Open renders nothing: it is the
 * common case, and a chip on every card would be noise rather than a signal.
 *
 * The palette is deliberately not touched — the severity colours mean severity
 * here, and a purple "merged" chip would read as an assumption signal. The icon
 * carries the meaning, the colour stays muted.
 */
export function PRStateMark({
  state,
  withLabel = false,
  className,
}: {
  state: PRState
  withLabel?: boolean
  className?: string
}) {
  if (state === "open") return null

  const { icon: Icon, label } = MARK[state]

  return (
    <span
      title={`This pull request is ${label}`}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 text-fg-muted",
        withLabel && "rounded-sm bg-raised px-1.5 py-px",
        className
      )}
    >
      <Icon aria-hidden className="size-3" />
      {withLabel ? (
        <span className="font-mono text-meta">{label}</span>
      ) : (
        <span className="sr-only">{label}</span>
      )}
    </span>
  )
}
