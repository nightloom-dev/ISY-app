"use client"

import { RepoSelect, type Repo } from "@/components/repo-select"

export interface PageHeaderProps {
  repos: Repo[]
  activeRepo: string | null
  onSelectRepo: (id: string | null) => void
}

/** HOMEPAGE_SPEC §2.A */
export function PageHeader({
  repos,
  activeRepo,
  onSelectRepo,
}: PageHeaderProps) {
  return (
    <header className="flex items-center justify-between">
      <h1 className="text-display font-semibold text-fg-strong">Triage</h1>
      <RepoSelect
        repos={repos}
        activeRepo={activeRepo}
        onSelectRepo={onSelectRepo}
      />
    </header>
  )
}
