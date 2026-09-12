/**
 * Route constants safe to import from anywhere.
 *
 * They used to live in `lib/api.ts`, which pulls in `next/headers` and is
 * therefore server-only; client components need the sign-in path too, so the
 * plain strings moved out of that module's reach.
 */

/**
 * Where an unauthenticated visitor is sent. It goes through the front-end
 * origin on purpose: the rewrite proxies GitHub's callback back through here,
 * so the session cookie is set for this origin rather than for the API's.
 */
export const SIGN_IN_PATH = "/auth/github?web=1"

/**
 * The dashboard's whole state: which tab, which repository. Both live in the
 * URL because both are applied by the server — the counts beside the tabs have
 * to agree with the list under them, and the archive is paged, so a filter in
 * `useState` would disagree with `total`. The 30-second `AutoRefresh` re-runs
 * the server component, which would also reset that state.
 */
export function dashboardHref(params: {
  view?: string
  repo?: string | null
}): string {
  const query = new URLSearchParams()
  if (params.view === "clean") query.set("view", "clean")
  if (params.repo) query.set("repo", params.repo)
  const suffix = query.toString()
  return suffix ? `/dashboard?${suffix}` : "/dashboard"
}

/** The account's keys: a page of its own, read from an endpoint of its own. */
export const API_KEYS_PATH = "/settings/api_keys"

/**
 * Which group `/settings` opens on. Inside that page the choice stays component
 * state — every group edits the same object, and a navigation per click would
 * throw away what a slider was in the middle of — but a link from another route
 * has nowhere else to carry it, so the page accepts it as a starting point.
 */
export function settingsHref(section?: string): string {
  return section ? `/settings?section=${encodeURIComponent(section)}` : "/settings"
}

/**
 * Where an upsell sends the reader.
 *
 * ponytail: an anchor on the landing page, which does not carry a pricing
 * section yet — it lands on the product rather than on nothing. One constant,
 * so the page that is being written is a one-line change here.
 */
export const PRICING_PATH = "/#pricing"
