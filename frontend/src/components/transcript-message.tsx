"use client"

import { ChevronRight } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  SEVERITY_CLASS,
  type CodeBlockData,
  type Severity,
  type UnifiedDiffData,
} from "@/lib/isy"
import { CodeBlock } from "@/components/code-block"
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
  /** Severity of the insight the reader arrived from — colours the anchor bar. */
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
 * ladder runs by who the transcript is about — agent, then the person, then the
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
 * the point — an output with no command above it is the thing this view existed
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

/** COMPONENTS §H — mono is raw tool output, sans is what a person said. */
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
          <CollapsibleTrigger className="group/tool flex w-fit cursor-pointer items-center gap-1.5 rounded-sm bg-raised px-2 py-1 transition-[background-color] duration-fast ease-isy hover:bg-hover">
            <ChevronRight
              aria-hidden
              className="size-2.75 shrink-0 text-fg-muted transition-transform duration-base ease-isy group-data-[panel-open]/tool:rotate-90"
            />
            <span className="tabular font-mono text-meta text-fg-muted">
              {toolName ?? "tool"}
              {lines !== undefined ? ` · ${lines} lines` : ""}
            </span>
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
          <p className="text-code text-fg">{content}</p>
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
