"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2, LogOut } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * Sign out: revoke the token the cookie carries, then drop the cookie.
 *
 * `credentials: "include"` because the cookie is what identifies the caller —
 * the request is same-origin through the rewrite, but the default would still
 * be enough only by accident.
 *
 * `refresh()` after `replace()` is not belt and braces: every product screen is
 * a server component, and the router cache would happily re-render the signed-in
 * payload it already holds. Replacing the entry keeps the back button from
 * walking into a page that now 401s.
 */
export function SignOutButton({ login }: { login?: string }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)

  const signOut = async () => {
    setPending(true)
    setFailed(false)
    try {
      const response = await fetch("/auth/logout", {
        method: "POST",
        credentials: "include",
      })
      // 401 is the same end state by another route: the token was already gone,
      // and the server clears the cookie on its way to saying so.
      if (!response.ok && response.status !== 401) {
        setFailed(true)
        setPending(false)
        return
      }
    } catch {
      setFailed(true)
      setPending(false)
      return
    }
    router.replace("/")
    router.refresh()
  }

  return (
    <div className="flex items-center gap-3">
      {failed && (
        <span role="status" className="text-meta text-critical">
          Not signed out
        </span>
      )}
      {login && (
        <span className="text-meta text-fg-muted">
          Signed in as <span className="text-fg">{login}</span>
        </span>
      )}
      <button
        type="button"
        onClick={signOut}
        disabled={pending}
        className={cn(
          "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-sm border border-border-subtle px-2.5 text-body",
          "transition-[background-color,border-color,color,opacity] duration-fast ease-isy",
          "text-fg-muted hover:border-border-default hover:text-fg active:bg-active",
          "disabled:cursor-not-allowed disabled:opacity-40"
        )}
      >
        {pending ? (
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
        ) : (
          <LogOut className="size-3.5" aria-hidden />
        )}
        Sign out
      </button>
    </div>
  )
}
