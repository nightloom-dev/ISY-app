"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronDown, X } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  CATEGORY_LABEL,
  SEVERITY_LABEL,
  SEVERITY_ORDER,
  VERDICT_LABEL,
  type AgentKind,
  type HistoryMode,
} from "@/lib/isy"

export type FilterKey =
  | "repo"
  | "agent"
  | "category"
  | "severity"
  | "verdict"
  | "state"
  | "window"

export type Filters = Partial<Record<FilterKey, string>>

export interface Option {
  id: string
  label: string
}

const WINDOWS: Option[] = [
  { id: "7d", label: "7 days" },
  { id: "2w", label: "2 weeks" },
  { id: "1m", label: "1 month" },
]

const STATES: Option[] = [
  { id: "open", label: "Open" },
  { id: "merged", label: "Merged" },
  { id: "closed", label: "Closed" },
]

/**
 * One chip. Built from scratch for the same reason `RepoSelect` was:
 * DESIGN_SYSTEM §10 limits the shadcn surface to six primitives, and a select
 * is not among them.
 */
function FilterChip({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: Option[]
  value?: string
  onChange: (value: string | undefined) => void
}) {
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

  if (options.length === 0) return null

  const current = options.find((option) => option.id === value)

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={cn(
          "group/chip flex h-7 cursor-pointer items-center gap-2 rounded-sm border px-2.5",
          "transition-[border-color,background-color,color] duration-fast ease-isy",
          current
            ? "border-border-default bg-selected"
            : "border-border-subtle hover:border-border-default hover:bg-hover"
        )}
      >
        <span
          className={cn(
            "text-body transition-[color] duration-fast ease-isy",
            current ? "text-fg-strong" : "text-fg-muted group-hover/chip:text-fg"
          )}
        >
          {current ? current.label : label}
        </span>
        <ChevronDown aria-hidden className="size-3 shrink-0 text-fg-faint" />
      </button>

      {open && (
        <ul
          role="listbox"
          className="absolute top-full left-0 z-[var(--z-popover)] mt-1 max-h-80 w-60 overflow-y-auto rounded-md border border-border-default bg-panel shadow-float"
        >
          <li role="option" aria-selected={value === undefined}>
            <button
              type="button"
              onClick={() => {
                onChange(undefined)
                setOpen(false)
              }}
              className={cn(
                "flex h-7 w-full cursor-pointer items-center px-2.5 text-left",
                "transition-[background-color] duration-fast ease-isy",
                value === undefined ? "bg-selected" : "hover:bg-hover"
              )}
            >
              <span className="text-body text-fg">Any {label.toLowerCase()}</span>
            </button>
          </li>
          {options.map((option) => (
            <li key={option.id} role="option" aria-selected={option.id === value}>
              <button
                type="button"
                onClick={() => {
                  onChange(option.id)
                  setOpen(false)
                }}
                className={cn(
                  "flex h-7 w-full cursor-pointer items-center px-2.5 text-left",
                  "transition-[background-color] duration-fast ease-isy",
                  option.id === value ? "bg-selected" : "hover:bg-hover"
                )}
              >
                <span className="clamp-1 text-body text-fg">{option.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Two words, one state: what a row in the log is. */
function ModeToggle({
  mode,
  onChange,
}: {
  mode: HistoryMode
  onChange: (mode: HistoryMode) => void
}) {
  return (
    <div className="flex h-7 items-center rounded-sm border border-border-subtle">
      {(["prs", "sessions"] as const).map((value) => (
        <button
          key={value}
          type="button"
          onClick={() => onChange(value)}
          aria-pressed={mode === value}
          className={cn(
            "h-full cursor-pointer px-2.5 text-body first:rounded-l-sm last:rounded-r-sm",
            "transition-[background-color,color] duration-fast ease-isy",
            mode === value
              ? "bg-selected text-fg-strong"
              : "text-fg-muted hover:bg-hover hover:text-fg"
          )}
        >
          {value === "prs" ? "Pull requests" : "Sessions"}
        </button>
      ))}
    </div>
  )
}

export interface HistoryFiltersProps {
  mode: HistoryMode
  filters: Filters
  repos: { id: string; name: string }[]
  agents: AgentKind[]
  onMode: (mode: HistoryMode) => void
  onChange: (key: FilterKey, value: string | undefined) => void
  onClear: () => void
}

export function HistoryFilters({
  mode,
  filters,
  repos,
  agents,
  onMode,
  onChange,
  onClear,
}: HistoryFiltersProps) {
  const set = (key: FilterKey) => (value: string | undefined) => onChange(key, value)
  const active = Object.values(filters).filter((value) => value !== undefined).length

  return (
    <div className="flex flex-wrap items-center gap-2">
      <FilterChip
        label="Repo"
        value={filters.repo}
        onChange={set("repo")}
        options={repos.map((repo) => ({ id: repo.id, label: repo.name }))}
      />
      <FilterChip
        label="Agent"
        value={filters.agent}
        onChange={set("agent")}
        options={agents.map((agent) => ({ id: agent, label: agent }))}
      />
      {/* A session has no signals and no verdict of its own: those chips would
          filter a column the sessions log does not have. */}
      {mode === "prs" && (
        <>
          <FilterChip
            label="Category"
            value={filters.category}
            onChange={set("category")}
            options={Object.entries(CATEGORY_LABEL).map(([id, label]) => ({ id, label }))}
          />
          <FilterChip
            label="Severity"
            value={filters.severity}
            onChange={set("severity")}
            options={SEVERITY_ORDER.map((id) => ({ id, label: SEVERITY_LABEL[id] }))}
          />
          <FilterChip
            label="Verdict"
            value={filters.verdict}
            onChange={set("verdict")}
            options={Object.entries(VERDICT_LABEL).map(([id, label]) => ({ id, label }))}
          />
          <FilterChip
            label="State"
            value={filters.state}
            onChange={set("state")}
            options={STATES}
          />
        </>
      )}
      <FilterChip
        label="Window"
        value={filters.window}
        onChange={set("window")}
        options={WINDOWS}
      />

      {active > 0 && (
        <button
          type="button"
          onClick={onClear}
          className={cn(
            "flex h-7 cursor-pointer items-center gap-1 rounded-sm px-2",
            "text-body text-fg-muted transition-[color,background-color] duration-fast ease-isy",
            "hover:bg-hover hover:text-fg"
          )}
        >
          <X aria-hidden className="size-3" />
          Clear
        </button>
      )}

      <span className="flex-1" />
      <ModeToggle mode={mode} onChange={onMode} />
    </div>
  )
}
