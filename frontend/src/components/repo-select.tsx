"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronDown } from "lucide-react"

import { UpsellNote } from "@/components/upsell"
import { cn } from "@/lib/utils"

export type Repo = {
  id: string
  name: string
  active: number
  /**
   * Listed but not openable on this plan (`account.ts:visibleRepos`). Optional
   * because the screens that reuse this selector for a filter get their list
   * from routes that are paid already.
   */
  locked?: boolean
}

export interface RepoSelectProps {
  repos: Repo[]
  activeRepo: string | null
  onSelectRepo: (id: string | null) => void
  allowAll?: boolean
}

const ALL = "All repositories"

/**
 * HOMEPAGE_SPEC §2.A. Built from scratch: DESIGN_SYSTEM §10 limits the shadcn
 * surface to Button, Badge, Separator, ScrollArea, Collapsible and Tooltip.
 */
export function RepoSelect({
  repos,
  activeRepo,
  onSelectRepo,
  allowAll = true,
}: RepoSelectProps) {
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

  // A single repository needs no selector at all.
  if (repos.length <= 1) return null

  const current = repos.find((r) => r.id === activeRepo)
  const anyLocked = repos.some((repo) => repo.locked)

  const choose = (id: string | null) => {
    onSelectRepo(id)
    setOpen(false)
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={cn(
          "group/select flex h-7 cursor-pointer items-center gap-2 rounded-sm border border-border-subtle px-2.5",
          "transition-[border-color,color] duration-fast ease-isy",
          "hover:border-border-default active:bg-active"
        )}
      >
        <span className="text-body text-fg-muted transition-[color] duration-fast ease-isy group-hover/select:text-fg">
          {current?.name ?? (allowAll ? ALL : (repos[0]?.name ?? ""))}
        </span>
        <ChevronDown aria-hidden className="size-3 shrink-0 text-fg-faint" />
      </button>

      {open && (
        <ul
          role="listbox"
          className="absolute top-full right-0 z-[var(--z-popover)] mt-1 w-60 overflow-hidden rounded-md border border-border-default bg-panel shadow-float"
        >
          {allowAll && (
            <SelectRow
              label={ALL}
              selected={activeRepo === null}
              onSelect={() => choose(null)}
            />
          )}
          {/* Every repository stays in the list, in its own place: one missing
              from the switcher reads as lost data, a blurred one reads as a
              plan. The lock is the blur plus the note under the list, not a
              panel over the names — a reader has to be able to see which
              repositories the plan is holding. */}
          {repos.map((repo) => (
            <SelectRow
              key={repo.id}
              label={repo.name}
              count={repo.active}
              selected={activeRepo === repo.id}
              locked={repo.locked}
              onSelect={() => choose(repo.id)}
            />
          ))}
          {anyLocked && (
            <li className="border-t border-border-subtle px-3 py-3">
              <UpsellNote />
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

function SelectRow({
  label,
  count,
  selected,
  locked = false,
  onSelect,
}: {
  label: string
  count?: number
  selected: boolean
  locked?: boolean
  onSelect: () => void
}) {
  // A locked row is out of the accessibility tree and out of the tab order:
  // text nobody can read is still read aloud otherwise, and a name the plan
  // does not open is not a choice.
  return (
    <li
      role={locked ? undefined : "option"}
      aria-selected={locked ? undefined : selected}
      aria-hidden={locked || undefined}
      inert={locked || undefined}
      className={cn(locked && "pointer-events-none select-none blur-[3px]")}
    >
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          "flex h-7 w-full cursor-pointer items-center gap-2 px-2.5 text-left",
          "transition-[background-color] duration-fast ease-isy",
          selected ? "bg-selected" : "hover:bg-hover"
        )}
      >
        <span className="clamp-1 flex-1 text-body text-fg">{label}</span>
        {count !== undefined && (
          <span className="tabular font-mono text-meta text-fg-muted">
            {count}
          </span>
        )}
      </button>
    </li>
  )
}
