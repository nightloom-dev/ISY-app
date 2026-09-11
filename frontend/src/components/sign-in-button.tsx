"use client"

import { useState } from "react"
import { Loader2 } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * The one control on the sign-in page.
 *
 * It stays an anchor: `/auth/github` is the API behind a rewrite, so the visit
 * has to be a real navigation and not a client-side route change. The click
 * handler only latches — a second click would issue a second `state` on the
 * server, and the first one would then be a pending value nobody ever spends.
 */
export function SignInButton({
  href,
  label = "Continue with GitHub",
}: {
  href: string
  label?: string
}) {
  const [pending, setPending] = useState(false)

  return (
    <a
      href={href}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      onClick={(event) => {
        if (pending) {
          event.preventDefault()
          return
        }
        setPending(true)
      }}
      className={cn(
        "inline-flex h-9 items-center justify-center gap-2 rounded-sm border px-4 text-body",
        "transition-[background-color,border-color,color,opacity] duration-fast ease-isy",
        pending
          ? "pointer-events-none cursor-default border-border-subtle bg-raised text-fg-muted"
          : "border-border-strong bg-raised text-fg-strong hover:border-fg-faint hover:bg-active"
      )}
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <GithubMark />
      )}
      {pending ? "Taking you to GitHub…" : label}
    </a>
  )
}

/** Lucide dropped its brand icons; this is GitHub's own mark, inlined. */
function GithubMark() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4 fill-current"
      aria-hidden
      focusable="false"
    >
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  )
}
