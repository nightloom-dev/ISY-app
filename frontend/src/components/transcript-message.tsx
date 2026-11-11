"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronDown, ChevronRight, ChevronUp } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  SEVERITY_CLASS,
  type CodeBlockData,
  type Severity,
  type UnifiedDiffData,
} from "@/lib/isy"
import { CodeBlock } from "@/components/code-block"
import { Markdown } from "@/components/markdown"
import { UnifiedDiff } from "@/components/unified-diff"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"

export interface TranscriptMessageProps {
  role: "user" | "assistant" | "tool"
  content: string
  lines?: number
  toolName?: string
  isAnchor: boolean
  defaultOpen?: boolean
  /** Severity of the insight the reader arrived from - colours the anchor bar. */
  anchorSeverity?: Severity
  diff?: UnifiedDiffData
  /** What a `Bash` call was asked to run, shown above what it printed. */
  command?: string
  /** The call ended in an error. */
  failed?: boolean
  /** What a `Read` returned. Rendered as code, not as output text. */
  code?: CodeBlockData
}

/**
 * Roles are told apart by how bright the bar is, never by hue: the three
 * severity colours mean severity and nothing else, so an assistant message can
 * no longer be mistaken for the assumption an insight anchored on it. The
 * ladder runs by who the transcript is about - agent, then the person, then the
 * machinery underneath.
 */
const ROLE_BORDER = {
  user: "border-border-strong",
  assistant: "border-fg-faint",
  tool: "border-border-subtle",
} as const

/**
 * The error text itself, and nothing around it: the chip, the command and the
 * panel stay as they are, so the red marks what failed rather than the fact
 * that something did. Dimmed off `--color-critical`, which at full strength is
 * the severity badge's colour and would put a stack trace on the same footing
 * as a critical finding.
 */
const FAILED_TEXT = "text-critical/70"

/**
 * One `Bash` call: what it was asked to run, then what came back.
 *
 * The two are one panel split by a rule rather than two, because the pairing is
 * the point - an output with no command above it is the thing this view existed
 * to fix. The `$` is unselectable so a copied command stays runnable.
 */
function BashCall({
  command,
  output,
  failed,
}: {
  command: string
  output: string
  failed?: boolean
}) {
  return (
    <div className="overflow-hidden rounded-sm border border-border-subtle bg-raised">
      <div className="flex gap-1.5 px-2 py-1">
        <span aria-hidden className="select-none font-mono text-code text-fg-faint">
          $
        </span>
        <pre className="min-w-0 flex-1 whitespace-pre-wrap font-mono text-code text-fg">
          {command}
        </pre>
      </div>

      {output ? (
        <pre
          className={cn(
            "whitespace-pre-wrap border-t border-border-subtle px-2 py-1 font-mono text-code",
            failed ? FAILED_TEXT : "text-fg-muted"
          )}
        >
          {output}
        </pre>
      ) : null}
    </div>
  )
}

/**
 * The head of what was said, and a way to the rest.
 *
 * Rendering the markdown gave the prose its line breaks back, and an agent's
 * answer to a big task is thirty of them - enough to push the tool calls it
 * sits between off the screen, which is the thing the drawer exists to show.
 * The clamp is a max-height and not `clamp-4`: `-webkit-line-clamp` counts
 * lines inside one box, and this is a stack of paragraphs, lists and code.
 *
 * Six lines, of which the last is never text: see `FADE`.
 */
const CLAMP = "max-h-[calc(var(--text-code)*var(--text-code--line-height)*6)]"

/**
 * The text fades into whatever is behind it - a mask rather than a gradient
 * over the top, because an anchored message sits on `bg-selected` and a
 * gradient would have to name a colour it cannot know.
 *
 * It reaches zero at 80%, not at the bottom edge: the label sits in the last
 * fifth, and text still half-visible under it collides with the words rather
 * than backing them. Four lines stay readable, the fifth dissolves, the sixth
 * is the band the label lives in.
 */
const FADE = "[mask-image:linear-gradient(to_bottom,#000_45%,transparent_80%)]"

const LABEL =
  "flex items-center gap-1 font-mono text-meta text-fg-muted transition-[color] duration-fast ease-isy"

function Prose({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [long, setLong] = useState(false)

  // Measured once, while still clamped: the text never changes under this
  // component, and reading it after the toggle would measure the open box.
  useEffect(() => {
    const el = ref.current
    if (el) setLong(el.scrollHeight > el.clientHeight + 1)
  }, [text])

  return (
    <div className="relative flex flex-col">
      <div
        ref={ref}
        className={cn("text-code text-fg", !open && cn("overflow-hidden", CLAMP, long && FADE))}
      >
        <Markdown text={text} />
      </div>

      {long && !open && (
        // The whole faded band opens the message, not a control under it: the
        // text going quiet is what says there is more, so that is what to click.
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={false}
          className="group/more absolute inset-x-0 bottom-0 top-[45%] flex cursor-pointer items-end"
        >
          <span className={cn(LABEL, "group-hover/more:text-fg-strong")}>
            Show more
            <ChevronDown aria-hidden className="size-2.75 shrink-0" />
          </span>
        </button>
      )}

      {long && open && (
        // A full-width rule ends the answer, so the tool calls under it read as
        // the next thing rather than as more of it.
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-expanded
          className="group/less mt-2 flex cursor-pointer items-center gap-2"
        >
          <span aria-hidden className="h-px flex-1 bg-border-subtle" />
          <span className={cn(LABEL, "group-hover/less:text-fg-strong")}>
            Collapse
            <ChevronUp aria-hidden className="size-2.75 shrink-0" />
          </span>
        </button>
      )}
    </div>
  )
}

/** COMPONENTS §H - mono is raw tool output, sans is what a person said. */
export function TranscriptMessage({
  role,
  content,
  lines,
  toolName,
  isAnchor,
  defaultOpen = false,
  anchorSeverity,
  diff,
  command,
  failed,
  code,
}: TranscriptMessageProps) {
  const preview = command?.trim().split("\n", 1)[0]
  const border =
    isAnchor && anchorSeverity
      ? SEVERITY_CLASS[anchorSeverity].selectedBorder
      : ROLE_BORDER[role]

  return (
    <article
      className={cn(
        "mb-3 flex flex-col gap-1 border-l-2 pl-3",
        border,
        isAnchor && "bg-selected"
      )}
    >
      {/* The tool chip already names the call; a "TOOL" eyebrow above it says it twice. */}
      {role === "tool" ? null : <p className="eyebrow text-fg-faint">{role}</p>}

      {role === "tool" ? (
        <Collapsible defaultOpen={defaultOpen} className="flex flex-col gap-1">
          <CollapsibleTrigger className="group/tool flex w-fit max-w-full cursor-pointer items-center gap-1.5 rounded-sm bg-raised px-2 py-1 transition-[background-color] duration-fast ease-isy hover:bg-hover">
            <ChevronRight
              aria-hidden
              className="size-2.75 shrink-0 text-fg-muted transition-transform duration-base ease-isy group-data-[panel-open]/tool:rotate-90"
            />
            <span className="shrink-0 font-mono text-meta text-fg-muted">{toolName ?? "tool"}</span>
            {/* Closed, a call read as nothing but its tool's name, and a drawer of
                them as though the agent had done nothing. The command's first line
                is what tells one apart from the next; it gives way before the count. */}
            {preview ? (
              <span className="min-w-0 truncate font-mono text-meta text-fg">{preview}</span>
            ) : null}
            {lines !== undefined ? (
              <span className="tabular shrink-0 font-mono text-meta text-fg-muted">
                · {lines} lines
              </span>
            ) : null}
          </CollapsibleTrigger>
          <CollapsibleContent className="h-[var(--collapsible-panel-height)] overflow-hidden transition-[height] duration-base ease-isy data-ending-style:h-0 data-starting-style:h-0">
            {command !== undefined ? (
              <BashCall command={command} output={content} failed={failed} />
            ) : code ? (
              <CodeBlock {...code} />
            ) : content ? (
              <pre
                className={cn(
                  "whitespace-pre-wrap font-mono text-code",
                  failed ? FAILED_TEXT : "text-fg-muted"
                )}
              >
                {content}
              </pre>
            ) : null}
            {diff && (
              <div className="pt-2">
                <UnifiedDiff {...diff} />
              </div>
            )}
          </CollapsibleContent>
        </Collapsible>
      ) : (
        <>
          <Prose text={content} />
          {diff && (
            <div className="pt-1">
              <UnifiedDiff {...diff} />
            </div>
          )}
        </>
      )}
    </article>
  )
}
