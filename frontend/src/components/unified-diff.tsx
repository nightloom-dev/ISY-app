import { cn } from "@/lib/utils"
import type { DiffLine, DiffLineKind, UnifiedDiffData } from "@/lib/isy"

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
 * 11px numbers on a 12px/1.6 line box. Spelled out rather than left to
 * `text-meta`, whose own line-height would break the row's alignment.
 */
const GUTTER = "text-[11px]/[19.2px] shrink-0 select-none font-mono"

/**
 * The last two directories and the file. The transcript carries the agent's
 * absolute path, which is a machine's home directory and 60 characters of noise
 * in a 520px drawer; the whole thing stays in the tooltip.
 */
function PathLabel({ file }: { file: string }) {
  const parts = file.split("/")
  const name = parts.pop() ?? file
  const dir = parts.length > 2 ? ["…", ...parts.slice(-2)] : parts

  return (
    <span className="truncate font-mono text-meta" title={file}>
      {dir.length > 0 && <span className="text-fg-muted">{dir.join("/")}/</span>}
      <span className="text-fg">{name}</span>
    </span>
  )
}

/** Highlighted, when the page had a grammar for the file. Plain text otherwise. */
function LineText({ line }: { line: DiffLine }) {
  if (!line.tokens) return <>{line.text}</>
  return (
    <>
      {line.tokens.map((token, i) => (
        <span key={i} style={token.color ? { color: token.color } : undefined}>
          {token.text}
        </span>
      ))}
    </>
  )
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
