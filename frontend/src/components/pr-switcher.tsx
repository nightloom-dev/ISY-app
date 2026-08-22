"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"

import { cn } from "@/lib/utils"
import { age } from "@/lib/format"
import { THRESHOLD_CLASS, thresholdOf } from "@/lib/isy"
import type { PRSummary } from "@/lib/mock"

export interface PRSwitcherProps {
  items: PRSummary[]
  now: number
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Centered fixed overlay — not anchored to the trigger. Extra classes merge onto the panel itself. */
  className?: string
}

/**
 * DESIGN_SYSTEM_PATCH §3 — deliberately not a command palette: pull requests
 * only, no commands, settings or navigation.
 */
export function PRSwitcher({
  items,
  now,
  open,
  onOpenChange,
  className,
}: PRSwitcherProps) {
  const router = useRouter()
  const [query, setQuery] = useState("")
  const [index, setIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((pr) =>
      `${pr.repo} #${pr.number} ${pr.title}`.toLowerCase().includes(q)
    )
  }, [items, query])

  // Cmd/Ctrl+K is global — it works on every screen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        onOpenChange(!open)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onOpenChange])

  // Reset while rendering rather than in an effect — the React-recommended
  // "adjust state when a prop changes" pattern.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setQuery("")
      setIndex(0)
    }
  }

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!panelRef.current?.contains(e.target as Node)) onOpenChange(false)
    }
    window.addEventListener("pointerdown", onPointerDown)
    return () => window.removeEventListener("pointerdown", onPointerDown)
  }, [open, onOpenChange])

  const go = (pr: PRSummary | undefined) => {
    if (!pr) return
    onOpenChange(false)
    router.push(pr.href)
  }

  return (
    <div
      aria-hidden={!open}
      className={cn(
        "fixed inset-0 z-[var(--z-modal)] flex items-start justify-center pt-32",
        "bg-black/50 transition-opacity duration-fast ease-isy",
        open ? "opacity-100" : "pointer-events-none opacity-0"
      )}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-label="Switch pull request"
        inert={!open || undefined}
        className={cn(
          "w-120 overflow-hidden rounded-md border border-border-default bg-panel shadow-float",
          "transition-[opacity,transform] duration-fast ease-isy",
          open ? "translate-y-0 opacity-100" : "-translate-y-1 opacity-0",
          className
        )}
      >
        <div className="flex h-10 items-center border-b border-border-subtle px-3">
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault()
                onOpenChange(false)
              } else if (e.key === "ArrowDown") {
                e.preventDefault()
                setIndex((i) => Math.min(i + 1, results.length - 1))
              } else if (e.key === "ArrowUp") {
                e.preventDefault()
                setIndex((i) => Math.max(i - 1, 0))
              } else if (e.key === "Enter") {
                e.preventDefault()
                go(results[index])
              }
            }}
            placeholder="Search pull requests"
            aria-label="Search pull requests"
            className="w-full bg-transparent text-body text-fg placeholder:text-fg-muted"
          />
        </div>

        <ul className="max-h-64 overflow-y-auto">
          {results.map((pr, i) => (
            <li key={pr.id}>
              <button
                type="button"
                onClick={() => go(pr)}
                onPointerEnter={() => setIndex(i)}
                aria-current={i === index}
                className={cn(
                  "flex h-8 w-full cursor-pointer items-center gap-2 px-3 text-left",
                  "transition-[background-color] duration-fast ease-isy",
                  i === index ? "bg-selected" : "hover:bg-hover"
                )}
              >
                <span
                  className={cn(
                    "tabular w-6 shrink-0 font-mono text-code",
                    pr.score === null
                      ? "text-fg-faint"
                      : THRESHOLD_CLASS[thresholdOf(pr.score)].fg
                  )}
                >
                  {pr.score ?? "──"}
                </span>
                <span className="clamp-1 w-20 shrink-0 text-body text-fg-muted">
                  {pr.repo}
                </span>
                <span className="tabular w-10 shrink-0 text-right text-body text-fg-muted">
                  #{pr.number}
                </span>
                <span className="clamp-1 min-w-0 flex-1 text-body text-fg">
                  {pr.title}
                </span>
                <span className="tabular w-9 shrink-0 text-right text-body text-fg-muted">
                  {age(pr.updatedAt, now)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
