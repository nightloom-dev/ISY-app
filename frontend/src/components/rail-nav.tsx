"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  CircleHelp,
  CircleUser,
  History,
  LayoutDashboard,
  SlidersHorizontal,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { IsyMark } from "@/components/isy-mark"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export type WebhookState = "live" | "degraded" | "down" | "pending"

export interface RailNavProps {
  webhook?: WebhookState
  lastSyncLabel?: string
}

/** DESIGN_SYSTEM_PATCH §2 — the product has no top header; this rail is it. */
export function RailNav({}: RailNavProps = {}) {
  const pathname = usePathname()

  // History used to be an anchor on the dashboard (`/dashboard#history`); it is
  // a screen of its own now, so the rail no longer watches the hash.
  const dashboardActive = pathname === "/dashboard"
  const historyActive = pathname === "/history"
  // `/settings/api_keys` is a settings screen too: the rail marks the area, not
  // the exact page.
  const settingsActive = pathname.startsWith("/settings")
  const supportActive = pathname === "/support"
  const accountActive = pathname === "/account"

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-y-0 left-0 z-[var(--z-rail)] flex w-[var(--layout-rail-global)] flex-col items-center gap-1 border-r border-border-default bg-canvas py-2"
    >
      <Link
        href="/dashboard"
        aria-label="ISY home"
        className="flex h-12 w-full items-center justify-center transition-opacity hover:opacity-80"
      >
        {/* Off the lucide 20px grid on purpose: the mark sits above the
            divider as the brand, not as the first nav item, and at icon
            weight it read as one. */}
        <IsyMark className="h-[26px] w-auto text-fg-strong" />
      </Link>

      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              href="/dashboard"
              aria-label="Dashboard"
              aria-current={dashboardActive ? "true" : undefined}
              className="relative flex h-12 w-full items-center justify-center"
            />
          }
        >
          <span
            aria-hidden
            className={cn(
              "absolute inset-y-0 left-0 w-0.5 bg-fg-strong",
              dashboardActive ? "block" : "hidden"
            )}
          />
          <span
            className={cn(
              "flex size-8 items-center justify-center rounded-sm transition-[background-color,color] duration-fast ease-isy",
              "hover:bg-hover active:bg-active",
              dashboardActive
                ? "text-fg-strong"
                : "text-fg-muted hover:text-fg-strong"
            )}
          >
            <LayoutDashboard className="size-4.5" aria-hidden />
          </span>
        </TooltipTrigger>
        <TooltipContent side="right">Dashboard</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              href="/history"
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
              href="/support"
              aria-label="Support"
              aria-current={supportActive ? "true" : undefined}
              className="relative flex h-12 w-full items-center justify-center"
            />
          }
        >
          <span
            aria-hidden
            className={cn(
              "absolute inset-y-0 left-0 w-0.5 bg-fg-strong",
              supportActive ? "block" : "hidden"
            )}
          />
          <span
            className={cn(
              "flex size-8 items-center justify-center rounded-sm transition-[background-color,color] duration-fast ease-isy",
              "hover:bg-hover active:bg-active",
              supportActive
                ? "text-fg-strong"
                : "text-fg-muted hover:text-fg-strong"
            )}
          >
            <CircleHelp className="size-4.5" aria-hidden />
          </span>
        </TooltipTrigger>
        <TooltipContent side="right">Support</TooltipContent>
      </Tooltip>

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
            <Link
              href="/account"
              aria-label="Profile"
              aria-current={accountActive ? "true" : undefined}
              className="relative flex h-12 w-full items-center justify-center"
            />
          }
        >
          <span
            aria-hidden
            className={cn(
              "absolute inset-y-0 left-0 w-0.5 bg-fg-strong",
              accountActive ? "block" : "hidden"
            )}
          />
          <span
            className={cn(
              "flex size-8 items-center justify-center rounded-sm transition-[background-color,color] duration-fast ease-isy",
              "hover:bg-hover active:bg-active",
              accountActive ? "text-fg-strong" : "text-fg-muted hover:text-fg-strong"
            )}
          >
            <CircleUser className="size-4.5" aria-hidden />
          </span>
        </TooltipTrigger>
        <TooltipContent side="right">Profile</TooltipContent>
      </Tooltip>
    </nav>
  )
}
