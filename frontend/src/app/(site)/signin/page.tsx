import type { Metadata } from "next"

import Link from "next/link"

import { IsyMark } from "@/components/isy-mark"
import { SignInButton } from "@/components/sign-in-button"
import { GITHUB_AUTH_PATH, PRIVACY_PATH, TERMS_PATH } from "@/lib/routes"

export const metadata: Metadata = {
  title: "Sign in - ISY",
}

/**
 * What the server says went wrong, in the only vocabulary it sends: a code, and
 * never the body of GitHub's answer. A code this page does not know still gets
 * a sentence - the list is the server's to extend.
 */
const FAILURE_TEXT: Record<string, string> = {
  state_expired:
    "That sign-in sat unfinished for too long, or it was already used. Starting again takes a second.",
  github_denied:
    "GitHub did not authorise the sign-in. Nothing was shared, and you can try again whenever you like.",
  exchange_failed:
    "GitHub would not finish the sign-in. Nothing changed on your account - one more try usually does it.",
  profile_failed:
    "GitHub authorised the sign-in, but your account could not be read. Try again in a moment.",
}

const FAILURE_FALLBACK = "The sign-in did not go through. Try again."

const SCOPE_NOTES = [
  "Zero-scope authorization",
  "Read-only identity: your account id and login, nothing else",
  "Repository access: none - the ISY GitHub App is installed separately",
]

/**
 * The one page an unauthenticated visitor is sent to.
 *
 * It lives outside `(app)`: the rail navigates a product this visitor cannot
 * reach yet, and the desktop min-width is not something to impose on a page
 * whose whole content is one button.
 *
 * `returnTo` is passed along, not trusted. The server validates it before it
 * binds it to the OAuth `state`, and reads it from that binding on the way back
 * - so a doctored value here ends at `/dashboard` rather than anywhere else.
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{
    returnTo?: string | string[]
    error?: string | string[]
    ref?: string | string[]
  }>
}) {
  const query = await searchParams
  const returnTo = typeof query.returnTo === "string" ? query.returnTo : undefined
  const failure = typeof query.error === "string" ? query.error : undefined
  // A referral link points here rather than at the landing: this is the page
  // that turns a visitor into an account, and the code has to survive the round
  // trip to GitHub. It is passed along, not trusted - the server shapes it,
  // binds it to the OAuth `state`, and redeems it only if the callback is the
  // one that created the account (`backend/server/src/routes/auth.ts`).
  const ref = typeof query.ref === "string" ? query.ref : undefined

  const href =
    GITHUB_AUTH_PATH +
    (returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : "") +
    (ref ? `&ref=${encodeURIComponent(ref)}` : "")

  // `Object.hasOwn`, not `??`: the code comes off the query string, and a plain
  // object answers `toString` or `constructor` with a function - which is not
  // `undefined`, so the fallback would not fire and React would be handed a
  // function to render.
  const failureText = failure
    ? Object.hasOwn(FAILURE_TEXT, failure)
      ? FAILURE_TEXT[failure]
      : FAILURE_FALLBACK
    : null

  return (
    <main className="flex min-h-full flex-col items-center justify-center bg-canvas px-6 py-16">
      <div className="flex w-full max-w-100 flex-col items-center gap-6 rounded-md border border-border-default bg-panel p-8">
        <IsyMark className="h-9 w-auto text-fg-strong" />

        <h1 className="text-display font-semibold text-fg-strong">
          Sign in to ISY
        </h1>

        {failureText && (
          <p
            role="alert"
            className="w-full rounded-md border border-critical-border bg-critical-bg px-4 py-3 text-meta text-fg"
          >
            {failureText}
          </p>
        )}

        <SignInButton
          href={href}
          label={failureText ? "Try again" : "Continue with GitHub"}
        />

        {ref && !failureText && (
          <p className="w-full text-center text-meta text-fg-muted">
            You are signing up on a referral link. The credits it carries land
            on your account as soon as you are in.
          </p>
        )}

        {/* Three lines under the button, flat: what the sign-in takes, what it
            does not, and who touches the repository instead. */}
        <ul className="flex w-full flex-col gap-1.5 text-meta text-fg-muted">
          {SCOPE_NOTES.map((note) => (
            <li key={note} className="flex gap-2">
              <span className="font-mono text-fg-faint" aria-hidden>
                +
              </span>
              {note}
            </li>
          ))}
        </ul>

        {/* The button is where the account is created, so this is the last
            moment both documents can be read before agreeing to them. Inside
            the card rather than under it: the card is the whole screen here,
            and a consent line outside its border reads as chrome. */}
        <p className="w-full border-t border-border-subtle pt-4 text-meta text-fg-muted">
          By continuing you agree to the{" "}
          <Link
            href={TERMS_PATH}
            className="text-fg underline underline-offset-4 hover:text-fg-strong"
          >
            Terms of Service
          </Link>{" "}
          and the{" "}
          <Link
            href={PRIVACY_PATH}
            className="text-fg underline underline-offset-4 hover:text-fg-strong"
          >
            Privacy Policy
          </Link>
          .
        </p>
      </div>
    </main>
  )
}
