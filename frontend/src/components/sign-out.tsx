"use client"

import { LogOut } from "lucide-react"
import { useState } from "react"
import { useRouter } from "next/navigation"

import { Button } from "@/components/ui/button"

/**
 * The only way out of the product. `POST /auth/logout` revokes the `ApiToken`
 * the cookie carries and clears the cookie - the CLI's token is a different row
 * and keeps working, which is the point of revoking one rather than all.
 *
 * The request goes to the relative path on purpose: the rewrite in
 * `next.config.ts` proxies `/auth/*` to the API, so the cookie is sent and the
 * `Set-Cookie` that clears it lands on this origin.
 */
export function SignOut() {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const signOut = async () => {
    setPending(true)
    setError(null)
    try {
      const response = await fetch("/auth/logout", { method: "POST" })
      // 401 is the same end state by another route: the token was already gone,
      // and the server clears the cookie on its way to saying so.
      if (!response.ok && response.status !== 401) {
        throw new Error(`the server answered ${response.status}`)
      }
      // `replace`, not `push`: the dashboard behind this page now needs a
      // sign-in, and Back should not walk into it. `refresh()` on top, because
      // every product screen is a server component and the router cache would
      // otherwise re-render the signed-in payload it still holds.
      router.replace("/")
      router.refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "could not sign out")
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant="outline" onClick={signOut} disabled={pending}>
        <LogOut aria-hidden className="size-3.5" />
        {pending ? "Signing out…" : "Sign out"}
      </Button>
      {error && (
        <p role="alert" className="text-meta text-critical">
          Still signed in: {error}
        </p>
      )}
    </div>
  )
}
