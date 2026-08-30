"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { History, SlidersHorizontal, SquareDot } from "lucide-react"

import { cn } from "@/lib/utils"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export type WebhookState = "live" | "degraded" | "down" | "pending"

const DOT_CLASS: Record<WebhookState, string> = {
  live: "bg-ok",
  degraded: "bg-friction animate-pulse-slow",
  down: "bg-critical",
  pending: "bg-fg-muted animate-pulse-slow",
}

const DOT_LABEL: Record<WebhookState, string> = {
  live: "Webhook live",
  degraded: "Webhook degraded",
  down: "Webhook down",
  pending: "Webhook pending",
}

/** DESIGN_SYSTEM_PATCH §2 — the product has no top header; this rail is it. */
export function RailNav({
  webhook,
  lastSyncLabel,
}: {
  webhook: WebhookState
  lastSyncLabel: string
}) {
  const pathname = usePathname()
  const [hash, setHash] = useState("")

  useEffect(() => {
    const read = () => setHash(window.location.hash)
    read()
    window.addEventListener("hashchange", read)
    return () => window.removeEventListener("hashchange", read)
  }, [])

  const historyActive = pathname === "/dashboard" && hash === "#history"
  const settingsActive = pathname === "/settings"

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-y-0 left-0 z-[var(--z-rail)] flex w-[var(--layout-rail-global)] flex-col items-center gap-1 border-r border-border-default bg-canvas py-2"
    >
      <Link
        href="/dashboard"
        aria-label="ISY dashboard"
        className="flex h-12 w-full items-center justify-center"
      >
        <SquareDot className="size-5 text-fg-strong" aria-hidden />
      </Link>

      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              href="/dashboard#history"
              aria-label="History"
              aria-current={historyActive ? "true" : undefined}
              className="relative flex h-12 w-full items-center justify-center"
            />
          }
        >
          <span
            aria-hidden
            className={cn(
              "absolute inset-y-0 left-0 w-0.5 bg-fg-strong",
              historyActive ? "block" : "hidden"
            )}
          />
          <span
            className={cn(
              "flex size-8 items-center justify-center rounded-sm transition-[background-color,color] duration-fast ease-isy",
              "hover:bg-hover active:bg-active",
              historyActive
                ? "text-fg-strong"
                : "text-fg-muted hover:text-fg-strong"
            )}
          >
            <History className="size-4.5" aria-hidden />
          </span>
        </TooltipTrigger>
        <TooltipContent side="right">History</TooltipContent>
      </Tooltip>

      <div className="flex-1" />

      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              href="/settings"
              aria-label="Settings"
              aria-current={settingsActive ? "true" : undefined}
              className="relative flex h-12 w-full items-center justify-center"
            />
          }
        >
          <span
            aria-hidden
            className={cn(
              "absolute inset-y-0 left-0 w-0.5 bg-fg-strong",
              settingsActive ? "block" : "hidden"
            )}
          />
          <span
            className={cn(
              "flex size-8 items-center justify-center rounded-sm transition-[background-color,color] duration-fast ease-isy",
              "hover:bg-hover active:bg-active",
              settingsActive ? "text-fg-strong" : "text-fg-muted hover:text-fg-strong"
            )}
          >
            <SlidersHorizontal className="size-4.5" aria-hidden />
          </span>
        </TooltipTrigger>
        <TooltipContent side="right">Settings</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger
          render={
            <span
              tabIndex={0}
              role="status"
              aria-label={`${DOT_LABEL[webhook]}, last sync ${lastSyncLabel}`}
              className="flex h-12 w-full items-center justify-center"
            />
          }
        >
          <span
            aria-hidden
            className={cn("size-1.5 rounded-full", DOT_CLASS[webhook])}
          />
        </TooltipTrigger>
        <TooltipContent side="right">
          {DOT_LABEL[webhook]} · last sync {lastSyncLabel}
        </TooltipContent>
      </Tooltip>
    </nav>
  )
}
