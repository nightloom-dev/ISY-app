import { GitMerge, GitPullRequestClosed } from "lucide-react"

import { cn } from "@/lib/utils"
import type { PRState } from "@/lib/isy"

const MARK = {
  merged: { icon: GitMerge, label: "merged" },
  closed: { icon: GitPullRequestClosed, label: "closed" },
} as const

/**
 * How a row in the archive got there. Every row has one - the archive is
 * closed pull requests - so the icon is the distinction between merged and
 * closed, not between marked and unmarked.
 *
 * The palette is deliberately left alone: the severity colours mean severity
 * here, and a purple "merged" mark would read as an assumption signal.
 */
export function PRStateMark({ state, className }: { state: PRState; className?: string }) {
  // Zone 1 keeps the open ones, so this is unreachable from the archive - but
  // the state is three-valued and the map is not.
  if (state === "open") return null

  const { icon: Icon, label } = MARK[state]

  return (
    <span title={`This pull request is ${label}`} className={cn("shrink-0 text-fg-muted", className)}>
      <Icon aria-hidden className="size-3" />
      <span className="sr-only">{label}</span>
    </span>
  )
}
