import type { Metadata } from "next"
import { Inter, JetBrains_Mono } from "next/font/google"

import "./globals.css"
import { RailNav, type WebhookState } from "@/components/rail-nav"
import { TooltipProvider } from "@/components/ui/tooltip"
import { api } from "@/lib/api"
import { age } from "@/lib/format"
import type { SystemStatusData } from "@/lib/isy"
import { requestNow } from "@/lib/now"

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] })
const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
})

export const metadata: Metadata = {
  title: "ISY",
  description: "What the agent decided, and what the diff does not show.",
}

/**
 * The rail is on every page, including the report — which a signed-out reader
 * can open by link. `pending` is what the dot says when we could not ask.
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

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const rail = await webhookState()

  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable} h-full`}
    >
      <body className="h-full">
        <TooltipProvider>
          <RailNav {...rail} />
          <div className="h-full pl-[var(--layout-rail-global)]">{children}</div>
        </TooltipProvider>
      </body>
    </html>
  )
}
