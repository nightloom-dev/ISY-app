import { cn } from "@/lib/utils"
import { SEVERITY_CLASS, SEVERITY_ICON, SEVERITY_LABEL, type Severity } from "@/lib/isy"

/**
 * The hero's standalone alert. Louder than the in-feed card on purpose: it is
 * the one thing on the first screen the reader has to look at, so it gets an
 * opaque fill, a full-strength outline and a shadow the feed card never has.
 */
export function InsightAlert({
  time,
  body,
  severity = "critical",
  className,
}: {
  time: string
  body: string
  severity?: Severity
  className?: string
}) {
  const Icon = SEVERITY_ICON[severity]

  return (
    <div
      className={cn(
        "flex overflow-hidden rounded-landing bg-[#251a1e] shadow-[0_18px_44px_-10px_rgba(0,0,0,0.77)]",
        "outline outline-critical",
        className
      )}
    >
      <span aria-hidden className="w-0.5 shrink-0 self-stretch bg-critical-line" />
      <div className="flex min-w-0 flex-1 flex-col gap-2 px-4 py-3">
        <div className="flex items-center gap-1.5">
          <Icon aria-hidden className="size-3.5 shrink-0 text-critical" />
          <span className="text-l-code-sm font-semibold tracking-eyebrow text-critical uppercase">
            {SEVERITY_LABEL[severity]}
          </span>
          <span className="flex-1" />
          <time className="tabular font-mono text-l-code-sm text-fg-muted">
            {time}
          </time>
        </div>
        <p className="text-[14px]/[22px] text-fg-strong">{body}</p>
      </div>
    </div>
  )
}

/**
 * The in-feed variant: tinted rather than filled, and indented to the feed's
 * content column so its text lines up with the node labels above it.
 */
export function InsightRow({
  severity,
  time,
  body,
  className,
}: {
  severity: Severity
  time: string
  body: string
  className?: string
}) {
  const Icon = SEVERITY_ICON[severity]
  const sev = SEVERITY_CLASS[severity]

  return (
    <div
      className={cn(
        "flex overflow-hidden rounded-md border",
        sev.bg,
        severity === "critical" ? "border-critical" : sev.border,
        className
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 px-3 py-2.5">
        <div className="flex items-center gap-1">
          <Icon aria-hidden className={cn("size-3 shrink-0", sev.fg)} />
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
            {time}
          </time>
        </div>
        <p className="text-l-caption text-fg-strong">{body}</p>
      </div>
    </div>
  )
}
