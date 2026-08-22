import type { Metadata } from "next"
import { Inter, JetBrains_Mono } from "next/font/google"

import "./globals.css"
import { RailNav } from "@/components/rail-nav"
import { TooltipProvider } from "@/components/ui/tooltip"

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] })
const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
})

export const metadata: Metadata = {
  title: "ISY",
  description: "What the agent decided, and what the diff does not show.",
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable} h-full`}
    >
      <body className="h-full">
        <TooltipProvider>
          <RailNav />
          <div className="h-full pl-[var(--layout-rail-global)]">{children}</div>
        </TooltipProvider>
      </body>
    </html>
  )
}
