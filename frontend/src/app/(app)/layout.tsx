import type { ReactNode } from "react"

import { RailNav, type WebhookState } from "@/components/rail-nav"
import { api } from "@/lib/api"
import { age } from "@/lib/format"
import type { SystemStatusData } from "@/lib/isy"
import { requestNow } from "@/lib/now"

/**
 * The rail is on every product screen, including the report — which a
 * signed-out reader can open by link. `pending` is what the dot says when we
 * could not ask.
 */
async function webhookState(): Promise<{ webhook: WebhookState; lastSyncLabel: string }> {
  try {
    const system = await api<SystemStatusData>("/api/v1/system")
    return {
      webhook: system.webhook,
      lastSyncLabel: system.lastSyncAt ? age(system.lastSyncAt, requestNow()) : "never",
    }
  } catch {
    return { webhook: "pending", lastSyncLabel: "unknown" }
  }
}

/** The desktop shell. `--layout-min` lives here, not on `body`: the landing
    at `/` is responsive and must not inherit a 1280px floor. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const rail = await webhookState()

  return (
    <div className="h-full min-w-[var(--layout-min)]">
      <RailNav {...rail} />
      <div className="h-full pl-[var(--layout-rail-global)]">{children}</div>
    </div>
  )
}
