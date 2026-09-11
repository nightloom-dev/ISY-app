"use client"

import type { ReactNode } from "react"

import { RepoSelect, type Repo } from "@/components/repo-select"

export interface PageHeaderProps {
  repos: Repo[]
  activeRepo: string | null
  onSelectRepo: (id: string | null) => void
  /** The view tabs, sitting on the same row as the title and the repo select. */
  tabs?: ReactNode
}

/** HOMEPAGE_SPEC §2.A */
export function PageHeader({
  repos,
  activeRepo,
  onSelectRepo,
  tabs,
}: PageHeaderProps) {
  return (
    <header className="flex items-center justify-between gap-6">
      <div className="flex min-w-0 items-center gap-6">
        <h1 className="text-display font-semibold text-fg-strong">Triage</h1>
        {tabs}
      </div>
      <RepoSelect
        repos={repos}
        activeRepo={activeRepo}
        onSelectRepo={onSelectRepo}
      />
    </header>
  )
}
