import { cn } from "@/lib/utils"
import type { CodeBlockData, CodeToken } from "@/lib/isy"

/**
 * 11px numbers on a 12px/1.6 line box. Spelled out rather than left to
 * `text-meta`, whose own line-height would break the row's alignment.
 */
export const GUTTER = "text-[11px]/[19.2px] shrink-0 select-none font-mono"

/**
 * The last two directories and the file. The transcript carries the agent's
 * absolute path, which is a machine's home directory and 60 characters of noise
 * in a 520px drawer; the whole thing stays in the tooltip.
 */
export function PathLabel({ file }: { file: string }) {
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
export function LineText({ line }: { line: { text: string; tokens?: CodeToken[] } }) {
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
 * What a `Read` returned: the file, not the tool's transcript of it.
 *
 * Same shell as `UnifiedDiff` - path header, `raised` panel, one number column
 * - minus the sign column, which is the whole difference between a file and a
 * change to one. The numbers are the file's own, carried over from the agent's
 * gutter (`report-view.ts:codeLines`), so a read that started at line 400 says
 * 400 rather than 1.
 */
export function CodeBlock({ file, lines, truncated }: CodeBlockData) {
  return (
    <div className="overflow-hidden rounded-sm border border-border-subtle bg-raised">
      <div className="flex items-center border-b border-border-subtle px-2 py-1">
        <PathLabel file={file} />
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-max py-1">
          {lines.map((line, i) => (
            <div key={i} className="flex w-full gap-2 px-2">
              <span className={cn(GUTTER, "tabular w-8 text-right text-fg-faint")}>{line.num}</span>
              <span
                className={cn(
                  "whitespace-pre font-mono text-code",
                  line.tokens ? "text-fg" : "text-fg-muted"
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
