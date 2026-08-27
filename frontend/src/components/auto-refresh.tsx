"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"

/**
 * Re-runs the server component on a timer, which is how a card gets from
 * `pending` to `ready` without the reader touching anything.
 *
 * HOMEPAGE_SPEC §7 puts realtime out of scope, and FRONT-BACK B says a refetch
 * covers the same ground — so this is the whole of it, rather than a socket.
 */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter()

  useEffect(() => {
    // A hidden tab is not being read; polling it only burns requests.
    const tick = () => {
      if (document.visibilityState === "visible") router.refresh()
    }
    const timer = setInterval(tick, seconds * 1000)
    return () => clearInterval(timer)
  }, [router, seconds])

  return null
}
