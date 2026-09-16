"use client"

import { Check, Copy } from "lucide-react"
import { useState } from "react"

import { umamiEvent } from "@/components/umami"
import { cn } from "@/lib/utils"

/**
 * The only interactive element on the landing that is not a link. It sits in
 * the corner of the terminal it copies from, so the command is written once —
 * as the first line of the output, where a shell would have written it.
 *
 * ponytail: no `document.execCommand` fallback and no error state — the
 * Clipboard API is everywhere the landing is read, and the line stays
 * selectable by hand if it ever is not.
 */
export function CopyButton({
  text,
  className,
  onCopy,
}: {
  text: string
  className?: string
  onCopy?: () => void
}) {
  const [copied, setCopied] = useState(false)

  return (
    <button
      type="button"
      onClick={() => {
        // Before the clipboard write rather than inside the callback, so a
        // browser that refuses the write does not also lose the click.
        onCopy?.()
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        })
      }}
      aria-label={`Copy ${text}`}
      className={cn(
        // `copy-reveal` is the container-hover rule in `globals.css`; the
        // button's own hover moves colour and nothing else.
        "copy-reveal inline-flex items-center gap-1.5 rounded-sm border border-border-subtle bg-raised px-2 py-1",
        "font-mono text-l-code-sm text-fg-muted transition-[color,opacity] duration-[var(--duration-base)] ease-out",
        "hover:text-fg-strong hover:duration-[var(--duration-fast)]",
        className
      )}
    >
      {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
      {copied ? "copied" : "copy"}
    </button>
  )
}

/**
 * The button on a strip of its own, for a command that is not the header of a
 * terminal — 09 installs, it does not print. The `$` is drawn, not copied: a
 * prompt pasted into a shell is a broken command.
 *
 * The event is passed in here rather than sent from inside `CopyButton`, which
 * is also the copy affordance on eight `/docs` snippets — `isy check --ping`,
 * an `.isy.yml` body, an upgrade command. Counting those as `Install copy`
 * would not have been extra signal, it would have been one name over three
 * different intentions. This is the one place where taking the command is a
 * decision to install: reading it is free.
 */
export function CopyCommand({ command }: { command: string }) {
  return (
    // `min-w-0` on the row itself: it sits in a grid, where an item
    // refuses to shrink below its content by default, so without it the
    // `overflow-x-auto` below never engages and a long command pushes the
    // copy button out of the card instead of scrolling inside it.
    <div className="group flex min-w-0 items-center gap-4 rounded-landing border border-border-default bg-raised px-4 py-3">
      {/* Wraps at the spaces rather than scrolling: the box is a narrow column
          in a split, so a command longer than `isy init` was cut off at both
          widths — and a reader about to paste something into a shell is owed
          the whole of it. */}
      <code className="min-w-0 flex-1 whitespace-pre-wrap font-mono text-l-code-sm text-fg md:text-l-code">
        <span className="select-none text-fg-muted">$ </span>
        {command}
      </code>
      <CopyButton
        text={command}
        className="shrink-0 border-transparent"
        onCopy={() => umamiEvent("Install copy")}
      />
    </div>
  )
}
