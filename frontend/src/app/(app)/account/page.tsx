import type { Metadata } from "next"
import { redirect } from "next/navigation"

import { AccountView } from "@/components/account-view"
import { WaitlistScreen } from "@/components/waitlist-screen"
import { Unauthorized, Waitlisted, api } from "@/lib/api"
import type { AccountData } from "@/lib/isy"
import { signInHref } from "@/lib/routes"

export const metadata: Metadata = {
  title: "Account — ISY",
}

/**
 * One request, because the endpoint is one answer: profile, plan, lifetime
 * counters and the spend window are aggregated server-side so the screen has
 * nothing left to compute — including `daysLeft`, which a browser in another
 * timezone would round to a different number.
 */
export default async function AccountPage() {
  let account: AccountData
  try {
    account = await api<AccountData>("/api/v1/account")
  } catch (error) {
    if (error instanceof Unauthorized) redirect(signInHref("/account"))
    if (error instanceof Waitlisted) return <WaitlistScreen />
    throw error
  }

  return <AccountView account={account} />
}
