import { redirect } from "next/navigation"

import type { Repo } from "@/components/repo-select"
import { SettingsView } from "@/components/settings-view"
import { Unauthorized, api } from "@/lib/api"
import type { RepoConfigResponse, UserSettings } from "@/lib/isy"
import { signInHref } from "@/lib/routes"

/** `GET /api/v1/me` — who the cookie belongs to. */
type Account = { id: string; githubId: number; githubLogin: string }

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
 *
 * It is also the screen that carries the sign-out: every product page shows the
 * rail, including the report, which a signed-out reader opens by link — a rail
 * button would offer to sign out visitors who never signed in.
 */
export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const asked = (await searchParams).repo
  // Rebuilt rather than read: a server component has no URL of its own, and
  // coming back to Settings without the repository that was open would lose it.
  const here =
    typeof asked === "string"
      ? `/settings?repo=${encodeURIComponent(asked)}`
      : "/settings"

  let data: [{ settings: UserSettings }, { repos: Repo[] }, Account]
  try {
    data = await Promise.all([
      api<{ settings: UserSettings }>("/api/v1/settings"),
      api<{ repos: Repo[] }>("/api/v1/repos"),
      api<Account>("/api/v1/me"),
    ])
  } catch (error) {
    if (error instanceof Unauthorized) redirect(signInHref(here))
    throw error
  }

  const [{ settings }, { repos }, account] = data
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
      login={account.githubLogin}
    />
  )
}
