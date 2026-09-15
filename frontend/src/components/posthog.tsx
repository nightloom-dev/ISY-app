"use client"

import posthog from "posthog-js"
import { useEffect, type ReactNode } from "react"

import { scrubUrls } from "@/lib/scrub-urls"

/**
 * PostHog, on the product screens and only for a reader who is signed in.
 *
 * `distinctId` absent is the whole switch, and it covers the case that matters:
 * a report at `/pr/<analysisId>` is readable by whoever holds the link, and
 * those readers sit inside `(app)` without a session. They get no init, so no
 * cookie, so no consent banner to write — and the unguessable link never leaves
 * for a third party. The cost is that the reach of a public report is not
 * measured at all; if that becomes a question, it is one for Umami, which is
 * cookieless and ours, and not for this.
 *
 * `autocapture` and `session_recording` are off on purpose, not by default.
 * These screens render file paths, signal titles and the transcript itself —
 * autocapture ships the text of whatever was clicked, and a replay ships the
 * page. Both would carry a customer's source code to a vendor who has no
 * business holding it. What replaces them is the handful of `capture` calls
 * this module's users make, each one with enumerable properties only.
 */
export function PostHogProvider({
  apiKey,
  host,
  distinctId,
  tier,
  children,
}: {
  apiKey?: string
  host?: string
  distinctId?: string
  tier?: string
  children: ReactNode
}) {
  useEffect(() => {
    if (!apiKey || !distinctId) return

    posthog.init(apiKey, {
      api_host: host ?? "https://eu.i.posthog.com",
      autocapture: false,
      disable_session_recording: true,
      // Anonymous events still arrive, they just do not mint a person. Nothing
      // here is anonymous today, but the flag is what keeps a future signed-out
      // surface from quietly filling the person table.
      person_profiles: "identified_only",
      // The automatic pageview carries the full `href`, and so does every
      // `capture` after it. On these screens the URL is the leak `autocapture:
      // false` does not cover — `lib/scrub-urls.ts` says which ones and why.
      capture_pageview: true,
      sanitize_properties: scrubUrls,
    })
    // The account id, not the GitHub login: a login can be renamed, and the
    // history behind it would come apart at the rename.
    posthog.identify(distinctId, tier ? { tier } : undefined)
  }, [apiKey, host, distinctId, tier])

  return children
}

/**
 * One event, with properties the sender can enumerate.
 *
 * `Record<string, string | number | boolean>` is the point rather than
 * `unknown`: it is what stops a caller reaching for the object it already has —
 * a signal, a PR, a session — and shipping its file paths and titles along with
 * the count it actually meant to send.
 *
 * A no-op until `init` has run, which is every signed-out reader and every
 * environment without `POSTHOG_KEY`.
 */
export function capture(
  event: string,
  properties?: Record<string, string | number | boolean>,
): void {
  if (!posthog.__loaded) return
  posthog.capture(event, properties)
}
