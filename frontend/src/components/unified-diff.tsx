import { cn } from "@/lib/utils"
import type { DiffLineKind, UnifiedDiffData } from "@/lib/isy"

const LINE_CLASS: Record<DiffLineKind, string> = {
  meta: "text-diff-meta",
  context: "text-fg-muted",
  add: "bg-diff-add-bg text-diff-add",
  del: "bg-diff-del-bg text-diff-del",
}

/**
 * COMPONENTS §I — unified inline; side-by-side is unreadable at 520px.
 * No syntax highlighting in the MVP, only diff colours. Ligatures are killed
 * globally for `.font-mono` so character-by-character comparison holds.
 */
export function UnifiedDiff({ file, lines }: UnifiedDiffData) {
  return (
    <div className="overflow-x-auto rounded-sm border border-border-subtle bg-raised py-2">
      <div className="min-w-max">
        <div className="px-2 pb-1">
          <span className="font-mono text-meta text-fg-muted">{file}</span>
        </div>
        {lines.map((line, i) => (
          <div
            key={i}
            className={cn(
              "flex items-center gap-2 px-2",
              LINE_CLASS[line.kind]
            )}
          >
            <span className="tabular w-5 shrink-0 select-none text-right font-mono text-meta text-fg-faint">
              {line.num ?? ""}
            </span>
            <span className="whitespace-pre font-mono text-code">
              {line.text}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
