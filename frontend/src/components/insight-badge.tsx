import { cn } from "@/lib/utils"
import { plural } from "@/lib/format"
import { SEVERITY_CLASS, SEVERITY_ICON, type Severity } from "@/lib/isy"

export interface InsightBadgeProps {
  severity: Severity
  count: number
}

/** HOMEPAGE_SPEC §2.C - no container: the badge is the hook, not a chip. */
export function InsightBadge({ severity, count }: InsightBadgeProps) {
  const Icon = SEVERITY_ICON[severity]
  const sev = SEVERITY_CLASS[severity]

  return (
    <span className="flex items-center gap-1">
      <Icon aria-hidden className={cn("size-3 shrink-0", sev.fg)} />
      <span className={cn("tabular font-mono text-meta", sev.fg)}>{count}</span>
      <span className={cn("eyebrow opacity-80", sev.fg)}>
        {plural(count, severity.toUpperCase())}
      </span>
    </span>
  )
}
