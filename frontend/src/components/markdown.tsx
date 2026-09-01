import { Square, SquareCheck } from "lucide-react"

import { cn } from "@/lib/utils"
import { parseBlocks, parseInline, type Item } from "@/lib/markdown"

const CODE_CLASS = "rounded-sm bg-raised px-1 font-mono text-code text-fg"

/** One line of markdown: `code` and **bold**, everything else as written. */
export function InlineMd({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((span, i) =>
        span.kind === "code" ? (
          <code key={i} className={CODE_CLASS}>
            {span.text}
          </code>
        ) : span.kind === "bold" ? (
          <strong key={i} className="font-semibold text-fg-strong">
            {span.text}
          </strong>
        ) : (
          <span key={i}>{span.text}</span>
        ),
      )}
    </>
  )
}

/**
 * A task item. The box is an icon rather than a disabled `input`: nothing here
 * is a control — the list is a snapshot of what the agent had ticked off, and a
 * real checkbox invites a click that would mean nothing.
 */
function Task({ item }: { item: Item }) {
  const done = item.checked === true
  const Box = done ? SquareCheck : Square

  return (
    <li className="flex items-start gap-1.5">
      <Box
        role="img"
        aria-label={done ? "done" : "not done"}
        className={cn("mt-0.5 size-3 shrink-0", done ? "text-fg-muted" : "text-fg-faint")}
      />
      <span className={cn("min-w-0 flex-1", done && "text-fg-muted")}>
        <InlineMd text={item.text} />
      </span>
    </li>
  )
}

/**
 * A block of markdown prose. Headings are bold text rather than `h1`–`h6`: the
 * drawer is one page-level document and an agent's `##` is not a section of it.
 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {parseBlocks(text).map((block, i) => {
        switch (block.kind) {
          case "heading":
            return (
              <p key={i} className="font-semibold text-fg-strong">
                <InlineMd text={block.text} />
              </p>
            )
          case "code":
            return (
              <pre
                key={i}
                className="overflow-x-auto rounded-sm border border-border-subtle bg-raised px-2 py-1 font-mono text-code text-fg-muted"
              >
                {block.lines.join("\n")}
              </pre>
            )
          case "list": {
            const List = block.ordered ? "ol" : "ul"
            // A task list carries its own boxes, so it loses the markers and
            // the indent they were hanging in.
            const tasks = block.items.every((item) => item.checked !== undefined)
            return (
              <List
                key={i}
                className={cn(
                  "flex flex-col gap-0.5",
                  tasks
                    ? "list-none"
                    : cn("pl-4", block.ordered ? "list-decimal" : "list-disc"),
                )}
              >
                {block.items.map((item, n) =>
                  item.checked !== undefined ? (
                    <Task key={n} item={item} />
                  ) : (
                    <li key={n} className="marker:text-fg-faint">
                      <InlineMd text={item.text} />
                    </li>
                  ),
                )}
              </List>
            )
          }
          default:
            // Soft breaks are the agent's own: it wraps its own lines, and
            // joining them would reflow a list of paths into a paragraph.
            return (
              <p key={i} className="whitespace-pre-wrap">
                <InlineMd text={block.lines.join("\n")} />
              </p>
            )
        }
      })}
    </div>
  )
}
