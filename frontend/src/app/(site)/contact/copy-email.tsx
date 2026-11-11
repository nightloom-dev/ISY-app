"use client"

import { Check, Copy } from "lucide-react"
import { useState } from "react"

/**
 * The address as a piece of text that copies itself. Type and colour are the
 * line's, not its own: it sits inside a meta row and has to read as part of it.
 *
 * `CopyButton` is the other half of this pattern and stays where it is: it
 * hides until its frame is hovered and labels itself "copy", which is right
 * over a block of machine output and wrong for the one string on the page a
 * reader came to take.
 *
 * ponytail: no `document.execCommand` fallback, same as `CopyButton` - the
 * Clipboard API is everywhere the landing is read, and the address stays
 * selectable by hand if it ever is not.
 */
export function CopyEmail({ email }: { email: string }) {
  const [copied, setCopied] = useState(false)

  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(email).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        })
      }}
      aria-label={`Copy ${email}`}
      className="inline-flex items-center gap-1.5 transition-colors duration-[var(--duration-base)] ease-out hover:text-fg-strong hover:duration-[var(--duration-fast)]"
    >
      {email}
      {copied ? <Check className="size-3 text-ok" /> : <Copy className="size-3" />}
      {/* The icon is the only thing that changes, and an icon swap is not an
          announcement. The live region is what a screen reader gets instead. */}
      <span aria-live="polite" className="sr-only">
        {copied ? "copied" : ""}
      </span>
    </button>
  )
}
