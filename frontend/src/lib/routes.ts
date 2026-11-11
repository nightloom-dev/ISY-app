/**
 * Route constants safe to import from anywhere.
 *
 * They used to live in `lib/api.ts`, which pulls in `next/headers` and is
 * therefore server-only; client components need the sign-in path too, so the
 * plain strings moved out of that module's reach.
 */

/**
 * Where an unauthenticated visitor is sent: a page of ours, not GitHub's. The
 * jump straight to `/auth/github` worked, but it left the visitor at a consent
 * screen with no idea what had asked for it - and no way back if they said no.
 */
export const SIGN_IN_PATH = "/signin"

/**
 * The API route the sign-in button points at. It goes through the front-end
 * origin on purpose: the rewrite proxies GitHub's callback back through here,
 * so the session cookie is set for this origin rather than for the API's.
 */
export const GITHUB_AUTH_PATH = "/auth/github?web=1"

/**
 * The sign-in, remembering where the visitor was headed.
 *
 * `returnTo` is a hint and nothing more: the server validates it when it issues
 * the `state`, binds it there, and takes it from the binding on the way back -
 * so what travels through this query string cannot decide where the callback
 * lands. `/dashboard` is what the server falls back to anyway, so it is left
 * out rather than spelled.
 */
export function signInHref(returnTo?: string | null): string {
  if (!returnTo || returnTo === "/dashboard") return SIGN_IN_PATH
  return `${SIGN_IN_PATH}?returnTo=${encodeURIComponent(returnTo)}`
}

/**
 * The dashboard's whole state: which tab, which repository. Both live in the
 * URL because both are applied by the server - the counts beside the tabs have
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
 * state - every group edits the same object, and a navigation per click would
 * throw away what a slider was in the middle of - but a link from another route
 * has nowhere else to carry it, so the page accepts it as a starting point.
 */
export function settingsHref(section?: string): string {
  return section ? `/settings?section=${encodeURIComponent(section)}` : "/settings"
}

/** Where an upsell sends the reader: the plans, not the landing page's anchor. */
export const PRICING_PATH = "/pricing"

/**
 * The two legal documents. They are named here rather than spelled at each use
 * because consent is given at the sign-in button: the footer, `/signin` and the
 * landing's beta card all have to point at the same two pages, and a typo in one
 * of them is a document the reader never saw before agreeing to it.
 */
export const PRIVACY_PATH = "/privacy"
export const TERMS_PATH = "/terms"

/** The App's public page; the slug follows the App's name, so a rename moves it. */
export const GITHUB_APP_URL = "https://github.com/apps/iseeyaai"

/**
 * Where people reach us fastest, shown on `/contact`, `/support` and `/pricing`. Kept in one
 * place so a changed handle cannot leave the two pages pointing at different
 * accounts.
 */
export const TELEGRAM = { handle: "@unwinned", href: "https://t.me/unwinned" }
export const EMAIL = "unwinned@nightloom-dev.com"
export const X = { handle: "@nightloom_dev", href: "https://x.com/nightloom_dev" }
