"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ChevronDown, Lock } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  HOT_SPOT_PERIODS,
  SEVERITY_LABEL,
  type HotSpotPeriod,
  type Severity,
  type UserTier,
} from "@/lib/isy"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export interface HotSpotsProps {
  window?: HotSpotPeriod | "week"
  items: { path: string; failures: number; dominant: Severity }[]
  sessions: number
  tier?: UserTier
  period?: HotSpotPeriod
  onSelectPeriod?: (period: HotSpotPeriod) => void
  loading?: boolean
}

const BAR: Record<Severity, string> = {
  critical:
    "bg-critical-bg group-hover/spot:bg-[color-mix(in_srgb,var(--color-critical)_11%,transparent)]",
  friction:
    "bg-friction-bg group-hover/spot:bg-[color-mix(in_srgb,var(--color-friction)_11%,transparent)]",
  assumption:
    "bg-assumption-bg group-hover/spot:bg-[color-mix(in_srgb,var(--color-assumption)_12%,transparent)]",
}

const COUNT: Record<Severity, string> = {
  critical: "text-critical",
  friction: "text-friction",
  assumption: "text-assumption",
}

const MAX_ROWS = 6

function periodSummary(period: HotSpotPeriod, sessions: number): string {
  const sessionWord = sessions === 1 ? "session" : "sessions"
  switch (period) {
    case "6h":
      return `Based on ${sessions} ${sessionWord} in the last 6 hours.`
    case "24h":
    case "1d":
      return `Based on ${sessions} ${sessionWord} in the last 24 hours.`
    case "2w":
      return `Based on ${sessions} ${sessionWord} in the last 2 weeks.`
    case "1m":
      return `Based on ${sessions} ${sessionWord} in the last month.`
    default:
      return `Based on ${sessions} ${sessionWord} this week.`
  }
}

interface PeriodSwitcherProps {
  currentPeriod: HotSpotPeriod
  tier: UserTier
  onSelect: (period: HotSpotPeriod) => void
  disabled?: boolean
}

function PeriodSwitcher({
  currentPeriod,
  tier,
  onSelect,
  disabled = false,
}: PeriodSwitcherProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false)
    }
    window.addEventListener("pointerdown", onPointerDown)
    window.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("pointerdown", onPointerDown)
      window.removeEventListener("keydown", onKey)
    }
  }, [open])

  const activeOption =
    HOT_SPOT_PERIODS.find((p) => p.id === currentPeriod) ?? HOT_SPOT_PERIODS[0]

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={cn(
          "group/select flex h-6 cursor-pointer items-center gap-1.5 rounded-sm border border-border-subtle bg-panel/60 px-2 text-meta text-fg-muted",
          "transition-[border-color,color,background-color] duration-fast ease-isy",
          "hover:border-border-default hover:text-fg active:bg-active",
          "disabled:cursor-not-allowed disabled:opacity-50"
        )}
      >
        <span>{activeOption.label}</span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-fg-faint transition-transform duration-fast ease-isy",
            open && "rotate-180"
          )}
        />
      </button>

      {open && (
        <ul
          role="listbox"
          className="absolute top-full right-0 z-[var(--z-popover)] mt-1 w-44 overflow-hidden rounded-md border border-border-default bg-panel p-1 shadow-float"
        >
          {HOT_SPOT_PERIODS.map((option) => {
            const isSelected = option.id === currentPeriod
            const isLocked = tier === "free" && option.paidOnly

            if (isLocked) {
              return (
                <li key={option.id} role="option" aria-selected={false}>
                  <Tooltip>
                    <TooltipTrigger
                      render={<div tabIndex={0} role="button" aria-disabled="true" />}
                      className="flex h-7 w-full cursor-not-allowed select-none items-center justify-between rounded-sm px-2 text-left text-meta text-fg-faint transition-[background-color] duration-fast ease-isy hover:bg-hover/40"
                    >
                      <span>{option.label}</span>
                      <span className="flex items-center gap-1 font-mono text-[10px] text-fg-faint">
                        <Lock aria-hidden className="size-2.5" />
                        <span>SOLO</span>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="left">
                      Available on Solo and higher. Upgrade to see longer windows.
                    </TooltipContent>
                  </Tooltip>
                </li>
              )
            }

            return (
              <li key={option.id} role="option" aria-selected={isSelected}>
                <button
                  type="button"
                  onClick={() => {
                    onSelect(option.id)
                    setOpen(false)
                  }}
                  className={cn(
                    "flex h-7 w-full cursor-pointer items-center justify-between rounded-sm px-2 text-left text-meta",
                    "transition-[background-color,color] duration-fast ease-isy",
                    isSelected
                      ? "bg-selected text-fg font-medium"
                      : "text-fg-muted hover:bg-hover hover:text-fg"
                  )}
                >
                  <span>{option.label}</span>
                  {isSelected && (
                    <span className="text-[10px] text-fg-faint">✓</span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/**
 * HOMEPAGE_SPEC §2.E said analytical, not navigational. It is both now: the
 * panel names a file and the only question it raises - "what went wrong in it?"
 * - is answered by the history log, so a row links there filtered to its path.
 */
export function HotSpots({
  window: initialWindow = "6h",
  items,
  sessions,
  tier = "free",
  period,
  onSelectPeriod,
  loading = false,
}: HotSpotsProps) {
  const [internalPeriod, setInternalPeriod] = useState<HotSpotPeriod>(
    period ?? (initialWindow === "week" ? "6h" : (initialWindow as HotSpotPeriod))
  )

  const activePeriod = period ?? internalPeriod
  const handleSelectPeriod = (nextPeriod: HotSpotPeriod) => {
    setInternalPeriod(nextPeriod)
    onSelectPeriod?.(nextPeriod)
  }

  const rows = items.slice(0, MAX_ROWS)
  const max = Math.max(1, ...rows.map((r) => r.failures))

  return (
    <section className="flex flex-col gap-3">
      <header className="flex items-center justify-between">
        <h2 className="eyebrow text-fg-muted">Hot spots</h2>
        <PeriodSwitcher
          currentPeriod={activePeriod}
          tier={tier}
          onSelect={handleSelectPeriod}
          disabled={loading}
        />
      </header>

      {rows.length === 0 ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-body text-fg-muted">Not enough data yet.</p>
          <p className="text-meta text-fg-faint">
            Hot spots appear after a few analyzed sessions.
          </p>
        </div>
      ) : (
        <>
          <div
            className={cn(
              "flex flex-col transition-opacity duration-fast",
              loading && "opacity-50"
            )}
          >
            {rows.map((row) => (
              <Tooltip key={row.path}>
                <TooltipTrigger
                  render={<Link href={`/history?file=${encodeURIComponent(row.path)}`} />}
                  className="group/spot relative flex h-8 items-center gap-2 overflow-hidden rounded-sm px-2"
                >
                  <span
                    aria-hidden
                    style={{ width: `${(row.failures / max) * 100}%` }}
                    className={cn(
                      "absolute inset-y-0 left-0 rounded-sm transition-[background-color] duration-fast ease-isy",
                      BAR[row.dominant]
                    )}
                  />
                  {/* Trimmed from the left: the file matters, the directory does not. */}
                  <span
                    dir="rtl"
                    className="clamp-1 relative min-w-0 flex-1 text-left font-mono text-code text-fg transition-[color] duration-fast ease-isy group-hover/spot:text-fg-strong"
                  >
                    {row.path}
                  </span>
                  <span
                    className={cn(
                      "tabular relative w-8 shrink-0 text-right font-mono text-code",
                      COUNT[row.dominant]
                    )}
                  >
                    {row.failures}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="left">
                  {row.path} · {row.failures} ×{" "}
                  {SEVERITY_LABEL[row.dominant].toLowerCase()} · open in history
                </TooltipContent>
              </Tooltip>
            ))}
          </div>

          <p className="text-meta text-fg-faint">
            {periodSummary(activePeriod, sessions)}
          </p>
        </>
      )}
    </section>
  )
}
