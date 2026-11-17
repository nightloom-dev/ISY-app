"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"

import { cn } from "@/lib/utils"
import type { PRSummary } from "@/lib/isy"
import { PRSwitcher } from "@/components/pr-switcher"

export interface BreadcrumbsProps {
  repo: string
  number: number
  title: string
  switcherItems: PRSummary[]
  now: number
}

/** DESIGN_SYSTEM_PATCH §3 - no frame, no fill; it only names where you are. */
export function Breadcrumbs({
  repo,
  number,
  title,
  switcherItems,
  now,
}: BreadcrumbsProps) {
  const [open, setOpen] = useState(false)

  return (
    <nav
      aria-label="Breadcrumb"
      className="flex h-11 shrink-0 items-center gap-2 border-b border-border-subtle"
    >
      <span className="shrink-0 text-body text-fg-muted">{repo}</span>
      <span aria-hidden className="text-body text-fg-faint">
        /
      </span>

      <span className="relative flex items-center gap-2 max-md:min-w-0">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="dialog"
          className={cn(
            "group/crumb flex cursor-pointer items-center gap-2 border-b border-transparent text-left max-md:min-w-0",
            "transition-[border-color] duration-fast ease-isy hover:border-border-strong"
          )}
        >
          <span className="text-body text-fg-strong max-md:truncate">
            #{number} {title}
          </span>
          <ChevronDown
            aria-hidden
            className="size-3 shrink-0 text-fg-faint transition-[color] duration-fast ease-isy group-hover/crumb:text-fg-muted"
          />
        </button>

        <PRSwitcher
          items={switcherItems}
          now={now}
          open={open}
          onOpenChange={setOpen}
        />
      </span>

      <span className="tabular ml-4 select-none font-mono text-meta text-fg-faint">
        ⌘K
      </span>

      <span className="flex-1" />
    </nav>
  )
}
