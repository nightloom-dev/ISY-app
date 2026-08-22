"use client"

import { ChevronRight } from "lucide-react"

import { cn } from "@/lib/utils"
import { SEVERITY_CLASS, type Severity, type UnifiedDiffData } from "@/lib/isy"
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
}

const ROLE_BORDER = {
  user: "border-border-strong",
  assistant: "border-assumption",
  tool: "border-border-subtle",
} as const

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
      <p className="eyebrow text-fg-faint">{role}</p>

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
            <pre className="whitespace-pre-wrap font-mono text-code text-fg-muted">
              {content}
            </pre>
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
