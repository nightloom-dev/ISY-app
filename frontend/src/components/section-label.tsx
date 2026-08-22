import { Separator } from "@/components/ui/separator"

export interface SectionLabelProps {
  label: string
  count: string | number
  /** HISTORY additionally carries a rule under the label. */
  rule?: boolean
}

/** HOMEPAGE_SPEC §2.B */
export function SectionLabel({ label, count, rule = false }: SectionLabelProps) {
  return (
    <div className="flex flex-col gap-3">
      <h2 className="flex items-center gap-1.5">
        <span className="eyebrow text-fg-muted">{label}</span>
        <span aria-hidden className="eyebrow text-fg-faint">
          ·
        </span>
        <span className="tabular font-mono text-meta text-fg-muted">
          {count}
        </span>
      </h2>
      {rule && <Separator />}
    </div>
  )
}
