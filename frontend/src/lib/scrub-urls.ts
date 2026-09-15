/**
 * Every URL property an analytics event carries, with the secrets taken out.
 *
 * PostHog attaches `$current_url` — the full `href` — to the automatic pageview
 * and to every explicit `capture` after it, which is what makes this necessary
 * rather than tidy. Three product screens put something in the URL that has no
 * business leaving: `/pr/<analysisId>` is a capability link, and whoever holds
 * it can read the report, its file paths and its transcript (the endpoint behind
 * it asks for no session); `/dashboard?repo=owner/name` and `/history?file=<path>`
 * name a customer's repository and its files. Turning `autocapture` off closed
 * the channel through the DOM and left this one open.
 *
 * What survives is the shape of the screen — `/pr/[id]`, `/dashboard` — which is
 * the whole of what `components/posthog.tsx` claims to collect and what
 * `/privacy` says it collects.
 *
 * Mutates and returns the same object, because that is the shape PostHog's
 * `sanitize_properties` hook is called with and expects back.
 */
export function scrubUrls(properties: Record<string, unknown>): Record<string, unknown> {
  // Matched by suffix rather than listed: the `$initial_*` copy of each of these
  // is a property too, and a list would have to grow with them.
  for (const [key, value] of Object.entries(properties)) {
    if (!/(current_url|pathname|referrer)$/.test(key)) continue
    if (typeof value !== "string") continue
    // Split rather than `new URL`: `$pathname` carries no origin, and a `URL`
    // built without a base would throw on it.
    const [path] = value.split("?")
    properties[key] = path.replace(/\/pr\/[^/]+/, "/pr/[id]")
  }
  return properties
}
