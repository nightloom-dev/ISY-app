import type { ReactNode } from "react"

import { PostHogProvider } from "@/components/posthog"
import { RailNav, type WebhookState } from "@/components/rail-nav"
import { api } from "@/lib/api"
import { age } from "@/lib/format"
import type { SystemStatusData } from "@/lib/isy"
import { requestNow } from "@/lib/now"

type Shell = {
  webhook: WebhookState
  lastSyncLabel: string
  /** Absent for a signed-out reader of a report, which is the one way in here
      without a session. Also what decides whether PostHog starts at all. */
  userId?: string
  tier?: string
}

/**
 * The rail is on every product screen, including the report - which a
 * signed-out reader can open by link. `pending` is what the dot says when we
 * could not ask.
 */
async function shell(): Promise<Shell> {
  try {
    const system = await api<SystemStatusData>("/api/v1/system")
    return {
      webhook: system.webhook,
      lastSyncLabel: system.lastSyncAt ? age(system.lastSyncAt, requestNow()) : "never",
      userId: system.userId,
      tier: system.tier,
    }
  } catch {
    return { webhook: "pending", lastSyncLabel: "unknown" }
  }
}

/** The desktop shell. `--layout-min` lives here, not on `body`, so the floor
    stays scoped to the product screens. A screen that lays itself out for a
    phone says so with `data-fluid`, and below `md` the floor and the rail step
    aside for it: that is the report, whose link is opened from a GitHub
    notification. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const { userId, tier, ...rail } = await shell()

  return (
    // Read at request time, not through `NEXT_PUBLIC_`, which the container
    // bakes into the bundle at build time. It works here and not on the public
    // pages because every screen in this group is dynamic already: each one
    // fetches the account's own data, so there is no prerender to bake into.
    <PostHogProvider
      apiKey={process.env.POSTHOG_KEY}
      host={process.env.POSTHOG_HOST}
      distinctId={userId}
      tier={tier}
    >
      <div className="h-full min-w-[var(--layout-min)] max-md:has-data-fluid:min-w-0 max-md:has-data-fluid:[&>nav]:hidden max-md:has-data-fluid:[&>div]:pl-0">
        <RailNav {...rail} />
        <div className="h-full pl-[var(--layout-rail-global)]">{children}</div>
      </div>
    </PostHogProvider>
  )
}
