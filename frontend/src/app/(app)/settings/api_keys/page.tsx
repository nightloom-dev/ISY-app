import type { Metadata } from "next"
import { redirect } from "next/navigation"

import { ApiKeysView } from "@/components/api-keys-view"
import { WaitlistScreen } from "@/components/waitlist-screen"
import { Unauthorized, Waitlisted, api } from "@/lib/api"
import { parseConnectCode } from "@/lib/isy"
import type { ApiKeysResponse } from "@/lib/isy"
import { requestNow } from "@/lib/now"
import { API_KEYS_PATH, signInHref } from "@/lib/routes"

export const metadata: Metadata = {
  title: "API keys — ISY",
}

/**
 * The keys this account signs with — the same `ApiToken` rows the CLI uploads
 * with and this browser is signed in on.
 *
 * A page of its own rather than a fifth group on `/settings`: those settings
 * narrow what ISY says, these decide who may say it, and the two have no
 * reason to be saved by the same form.
 *
 * `?connect=<code>` means a terminal is waiting: `isy init` opened a pairing
 * and sent the browser here, so a key made on this page goes back to it
 * instead of being copied across the screen (`backend/server/src/pairing.ts`).
 * The code rides through the sign-in as part of `returnTo` — a machine being
 * set up for the first time is a browser that has never signed in either.
 */
export default async function ApiKeysPage({
  searchParams,
}: {
  searchParams: Promise<{ connect?: string | string[] }>
}) {
  const query = await searchParams
  const connect = parseConnectCode(query.connect)
  const here = connect
    ? `${API_KEYS_PATH}?connect=${encodeURIComponent(connect)}`
    : API_KEYS_PATH

  let data: ApiKeysResponse
  try {
    data = await api<ApiKeysResponse>("/api/v1/keys")
  } catch (error) {
    if (error instanceof Unauthorized) redirect(signInHref(here))
    // Kept for a server that still gates this endpoint on the waitlist. The
    // one it runs against does not (`routes/keys.ts`): an account that cannot
    // reach this screen cannot finish `isy init` either.
    if (error instanceof Waitlisted) return <WaitlistScreen />
    throw error
  }

  return (
    <ApiKeysView
      keys={data.keys}
      max={data.max}
      waitlisted={data.waitlisted ?? false}
      connect={connect}
      now={requestNow()}
    />
  )
}
