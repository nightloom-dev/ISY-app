import { cn } from "@/lib/utils"
import type { DiffLineKind, UnifiedDiffData } from "@/lib/isy"
import { GUTTER, LineText, PathLabel } from "@/components/code-block"

/** The tint under the whole row, and the hunk header's own lift off `raised`. */
const ROW: Record<DiffLineKind, string> = {
  meta: "bg-hover",
  context: "",
  add: "bg-diff-add-bg",
  del: "bg-diff-del-bg",
}

/**
 * The colour a line falls back to when nothing highlighted it — an extension
 * `lib/highlight.ts` has no grammar for. With tokens the syntax colours speak
 * and the tint plus the sign column carry the diff.
 */
const PLAIN: Record<DiffLineKind, string> = {
  meta: "text-diff-meta",
  context: "text-fg-muted",
  add: "text-diff-add",
  del: "text-diff-del",
}

const SIGN: Record<DiffLineKind, { glyph: string; className: string }> = {
  meta: { glyph: "", className: "" },
  context: { glyph: "", className: "" },
  add: { glyph: "+", className: "text-diff-add" },
  del: { glyph: "-", className: "text-diff-del" },
}

/**
 * COMPONENTS §I — unified inline; side-by-side is unreadable at 520px.
 *
 * One number column, not two: the numbers are relative to the fragment the tool
 * was called with (`report-view.ts:diffOfEdit`), so a second column would spend
 * width implying a precision that is not there.
 *
 * Ligatures are killed globally for `.font-mono` so character-by-character
 * comparison holds. The `+`/`-` lives in its own column rather than in the text,
 * which keeps a copied diff pasteable and leaves the text free to be coloured
 * by syntax instead of by kind.
 */
export function UnifiedDiff({ file, lines, truncated }: UnifiedDiffData) {
  return (
    <div className="overflow-hidden rounded-sm border border-border-subtle bg-raised">
      <div className="flex items-center border-b border-border-subtle px-2 py-1">
        <PathLabel file={file} />
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-max py-1">
          {lines.map((line, i) => (
            <div key={i} className={cn("flex w-full gap-2 px-2", ROW[line.kind])}>
              <span className={cn(GUTTER, "tabular w-6 text-right text-fg-faint")}>
                {line.newNum ?? line.oldNum ?? ""}
              </span>
              <span className={cn(GUTTER, "w-2.5", SIGN[line.kind].className)}>
                {SIGN[line.kind].glyph}
              </span>
              <span
                className={cn(
                  "whitespace-pre font-mono text-code",
                  line.tokens ? "text-fg" : PLAIN[line.kind]
                )}
              >
                <LineText line={line} />
              </span>
            </div>
          ))}
        </div>
      </div>

      {truncated ? (
        <div className="border-t border-border-subtle px-2 py-1 font-mono text-meta text-fg-muted">
          {truncated} more {truncated === 1 ? "line" : "lines"}
        </div>
      ) : null}
    </div>
  )
}
