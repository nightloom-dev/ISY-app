import Link from "next/link"

import { API_KEYS_PATH, settingsHref } from "@/lib/routes"
import { cn } from "@/lib/utils"

/**
 * The left rail of the settings screens, shared by both of them.
 *
 * The four analysis groups are one page and one object, so on `/settings` they
 * are buttons that move component state. Keys are a page of their own - a
 * different endpoint, a write that hands back a secret - so that entry is
 * always a link, and from it the four become links back.
 *
 * No `"use client"` on purpose: nothing here is a hook, so `/settings` can read
 * `SETTINGS_SECTIONS` on the server to make sense of `?section=`, while the
 * client components that render the nav pull it into their own bundle.
 */
export const SETTINGS_SECTIONS = [
  { id: "silence", label: "Silence" },
  { id: "categories", label: "Categories" },
  { id: "thresholds", label: "Thresholds" },
  { id: "paths", label: "Ignored paths" },
] as const

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"]

/** The groups plus the page that is not one of them. */
export type SettingsNavId = SettingsSectionId | "api_keys"

/** A section name from a URL, or undefined for anything that is not one. */
export function parseSection(value: unknown): SettingsSectionId | undefined {
  return SETTINGS_SECTIONS.find((one) => one.id === value)?.id
}

const ITEM_CLASS =
  "flex h-8 items-center justify-between gap-2 rounded-sm px-2.5 text-left text-body transition-[background-color,color] duration-fast ease-isy"

const STATE_CLASS = (active: boolean) =>
  active ? "bg-selected text-fg-strong" : "text-fg-muted hover:bg-hover hover:text-fg"

export interface SettingsNavProps {
  active: SettingsNavId
  /**
   * Present on `/settings`, where picking a group is a state change. Absent
   * elsewhere, which turns the groups into links back to that page.
   */
  onSelect?: (id: SettingsSectionId) => void
  counts?: Partial<Record<SettingsNavId, string>>
}

export function SettingsNav({ active, onSelect, counts }: SettingsNavProps) {
  return (
    <nav
      aria-label="Settings sections"
      className="flex w-56 shrink-0 flex-col gap-1"
    >
      {SETTINGS_SECTIONS.map((one) =>
        onSelect ? (
          <button
            key={one.id}
            type="button"
            onClick={() => onSelect(one.id)}
            aria-current={active === one.id ? "true" : undefined}
            className={cn(ITEM_CLASS, "cursor-pointer", STATE_CLASS(active === one.id))}
          >
            <Item label={one.label} count={counts?.[one.id]} />
          </button>
        ) : (
          <Link
            key={one.id}
            href={settingsHref(one.id)}
            aria-current={active === one.id ? "true" : undefined}
            className={cn(ITEM_CLASS, STATE_CLASS(active === one.id))}
          >
            <Item label={one.label} count={counts?.[one.id]} />
          </Link>
        )
      )}

      {/* The keys are not a group of the same form, and the rule about them is
          the opposite one: these settings only ever narrow, a key opens a door. */}
      <Link
        href={API_KEYS_PATH}
        aria-current={active === "api_keys" ? "true" : undefined}
        className={cn(ITEM_CLASS, STATE_CLASS(active === "api_keys"))}
      >
        <Item label="API keys" count={counts?.api_keys} />
      </Link>
    </nav>
  )
}

function Item({ label, count }: { label: string; count?: string }) {
  return (
    <>
      <span>{label}</span>
      {count && (
        <span className="tabular font-mono text-meta text-fg-muted">{count}</span>
      )}
    </>
  )
}
