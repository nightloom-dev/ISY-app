import { redirect } from "next/navigation"

import type { Repo } from "@/components/repo-select"
import { parseSection } from "@/components/settings-nav"
import { SettingsView } from "@/components/settings-view"
import { WaitlistScreen } from "@/components/waitlist-screen"
import { Unauthorized, Waitlisted, api } from "@/lib/api"
import type { RepoConfigResponse, UserSettings } from "@/lib/isy"
import { signInHref } from "@/lib/routes"

/**
 * The account's analysis settings — the object `isy settings` prints — with the
 * repository's own `.isy.yml` beside it.
 *
 * The pair is the reason this screen exists: a personal setting only ever
 * narrows what the repository allows (§10), and a form that shows both makes
 * that rule visible instead of documented.
 *
 * The repository is in the query string rather than in component state, because
 * its config is read here, on the server: picking another one is a navigation.
 * `?section=` is not the same kind of thing — nothing on the server depends on
 * it. It is only how a link from the keys page says which group to open on.
 */
export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const query = await searchParams
  const asked = query.repo
  // Rebuilt rather than read: a server component has no URL of its own, and
  // coming back to Settings without the repository that was open would lose it.
  const here =
    typeof asked === "string"
      ? `/settings?repo=${encodeURIComponent(asked)}`
      : "/settings"

  let data: [{ settings: UserSettings }, { repos: Repo[] }]
  try {
    data = await Promise.all([
      api<{ settings: UserSettings }>("/api/v1/settings"),
      api<{ repos: Repo[] }>("/api/v1/repos"),
    ])
  } catch (error) {
    if (error instanceof Unauthorized) redirect(signInHref(here))
    if (error instanceof Waitlisted) return <WaitlistScreen />
    throw error
  }

  const [{ settings }, { repos }] = data
  const selected =
    typeof asked === "string" && repos.some((repo) => repo.id === asked)
      ? asked
      : (repos[0]?.id ?? null)

  let config: RepoConfigResponse | null = null
  if (selected) {
    try {
      config = await api<RepoConfigResponse>(
        `/api/v1/repo-config?repo=${encodeURIComponent(selected)}`
      )
    } catch {
      // A repository whose config we cannot read still leaves the form usable:
      // these settings are the account's, not the repository's.
    }
  }

  return (
    <SettingsView
      repos={repos}
      activeRepo={selected}
      settings={settings}
      config={config}
      initialSection={parseSection(query.section)}
    />
  )
}
