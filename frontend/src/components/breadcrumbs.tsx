"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"

import { cn } from "@/lib/utils"
import { PRSwitcher } from "@/components/pr-switcher"
import type { PRSummary } from "@/lib/mock"

export interface BreadcrumbsProps {
  repo: string
  number: number
  title: string
  switcherItems: PRSummary[]
  now: number
}

/** DESIGN_SYSTEM_PATCH §3 — no frame, no fill; it only names where you are. */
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
      <span className="text-body text-fg-muted">{repo}</span>
      <span aria-hidden className="text-body text-fg-faint">
        /
      </span>

      <span className="relative flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="dialog"
          className={cn(
            "group/crumb flex cursor-pointer items-center gap-2 border-b border-transparent text-left",
            "transition-[border-color] duration-fast ease-isy hover:border-border-strong"
          )}
        >
          <span className="text-body text-fg-strong">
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
          className="absolute top-full left-0 mt-4"
        />
      </span>

      <span className="flex-1" />
      <span className="tabular select-none font-mono text-meta text-fg-faint">
        ⌘K
      </span>
    </nav>
  )
}
