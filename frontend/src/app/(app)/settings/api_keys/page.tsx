import type { Metadata } from "next"
import { redirect } from "next/navigation"

import { ApiKeysView } from "@/components/api-keys-view"
import { WaitlistScreen } from "@/components/waitlist-screen"
import { Unauthorized, Waitlisted, api } from "@/lib/api"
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
 */
export default async function ApiKeysPage() {
  let data: ApiKeysResponse
  try {
    data = await api<ApiKeysResponse>("/api/v1/keys")
  } catch (error) {
    if (error instanceof Unauthorized) redirect(signInHref(API_KEYS_PATH))
    if (error instanceof Waitlisted) return <WaitlistScreen />
    throw error
  }

  return <ApiKeysView keys={data.keys} max={data.max} now={requestNow()} />
}
