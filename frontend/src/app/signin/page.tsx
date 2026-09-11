import type { Metadata } from "next"

import { IsyMark } from "@/components/isy-mark"
import { SignInButton } from "@/components/sign-in-button"
import { GITHUB_AUTH_PATH } from "@/lib/routes"

export const metadata: Metadata = {
  title: "Sign in — ISY",
}

/**
 * What the server says went wrong, in the only vocabulary it sends: a code, and
 * never the body of GitHub's answer. A code this page does not know still gets
 * a sentence — the list is the server's to extend.
 */
const FAILURE_TEXT: Record<string, string> = {
  state_expired:
    "That sign-in sat unfinished for too long, or it was already used. Starting again takes a second.",
  github_denied:
    "GitHub did not authorise the sign-in. Nothing was shared, and you can try again whenever you like.",
  exchange_failed:
    "GitHub would not finish the sign-in. Nothing changed on your account — one more try usually does it.",
  profile_failed:
    "GitHub authorised the sign-in, but your account could not be read. Try again in a moment.",
}

const FAILURE_FALLBACK = "The sign-in did not go through. Try again."

/**
 * The one page an unauthenticated visitor is sent to.
 *
 * It lives outside `(app)`: the rail navigates a product this visitor cannot
 * reach yet, and the desktop min-width is not something to impose on a page
 * whose whole content is one button.
 *
 * `returnTo` is passed along, not trusted. The server validates it before it
 * binds it to the OAuth `state`, and reads it from that binding on the way back
 * — so a doctored value here ends at `/dashboard` rather than anywhere else.
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[]; error?: string | string[] }>
}) {
  const query = await searchParams
  const returnTo = typeof query.returnTo === "string" ? query.returnTo : undefined
  const failure = typeof query.error === "string" ? query.error : undefined

  const href = returnTo
    ? `${GITHUB_AUTH_PATH}&returnTo=${encodeURIComponent(returnTo)}`
    : GITHUB_AUTH_PATH

  // `Object.hasOwn`, not `??`: the code comes off the query string, and a plain
  // object answers `toString` or `constructor` with a function — which is not
  // `undefined`, so the fallback would not fire and React would be handed a
  // function to render.
  const failureText = failure
    ? Object.hasOwn(FAILURE_TEXT, failure)
      ? FAILURE_TEXT[failure]
      : FAILURE_FALLBACK
    : null

  return (
    <main className="flex min-h-full items-center justify-center bg-canvas px-6 py-16">
      <div className="flex w-full max-w-100 flex-col gap-8">
        <div className="flex flex-col gap-4">
          <IsyMark className="h-7 w-auto text-fg-strong" />
          <div className="flex flex-col gap-2">
            <h1 className="text-display font-semibold text-fg-strong">
              Sign in to ISY
            </h1>
            <p className="text-body text-fg-muted">
              ISY reads how an agent got to the diff, and says something on the
              pull request only when the process left a mark.
            </p>
          </div>
        </div>

        {failureText && (
          <p
            role="alert"
            className="rounded-md border border-critical-border bg-critical-bg px-4 py-3 text-meta text-fg"
          >
            {failureText}
          </p>
        )}

        <SignInButton
          href={href}
          label={failureText ? "Try again" : "Continue with GitHub"}
        />

        <p className="text-meta leading-[1.6] text-fg-muted">
          The OAuth app asks GitHub for no scopes at all. It reads your account
          id and login once, to know whose sessions these are, and the GitHub
          token is dropped the moment it has. Pull requests are read and
          commented on by the ISY GitHub App, which is installed separately —
          this sign-in grants it nothing.
        </p>
      </div>
    </main>
  )
}
