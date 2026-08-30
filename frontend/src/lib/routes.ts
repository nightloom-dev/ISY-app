/**
 * Route constants safe to import from anywhere.
 *
 * They used to live in `lib/api.ts`, which pulls in `next/headers` and is
 * therefore server-only; the landing's client components need the sign-in path
 * too, so the plain strings moved out of that module's reach.
 */

/**
 * Where an unauthenticated visitor is sent. It goes through the front-end
 * origin on purpose: the rewrite proxies GitHub's callback back through here,
 * so the session cookie is set for this origin rather than for the API's.
 */
export const SIGN_IN_PATH = "/auth/github?web=1"
