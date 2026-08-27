import { cookies } from "next/headers"

/**
 * The API, from a server component.
 *
 * The rewrites in `next.config.ts` only cover requests the browser makes; a
 * server component has to call the absolute URL itself. The session cookie is
 * forwarded by hand for the same reason — `fetch` on the server carries no
 * browser state.
 */
const API_URL = process.env.API_URL ?? "http://localhost:3000"

/** Thrown when the API refuses the request. Pages turn this into a sign-in. */
export class Unauthorized extends Error {
  constructor() {
    super("not signed in")
  }
}

/** Thrown when the API says the row is gone. Pages turn this into a 404. */
export class NotFound extends Error {
  constructor() {
    super("no such report")
  }
}

export async function api<T>(path: string): Promise<T> {
  const cookie = (await cookies()).toString()

  const response = await fetch(`${API_URL}${path}`, {
    headers: cookie ? { cookie } : {},
    // Every screen here is a live view of a queue; a cached one would be wrong.
    cache: "no-store",
  })

  if (response.status === 401) throw new Unauthorized()
  if (response.status === 404) throw new NotFound()
  if (!response.ok) {
    throw new Error(`GET ${path} answered ${response.status}`)
  }
  return (await response.json()) as T
}

/**
 * Where an unauthenticated visitor is sent. It goes through the front-end
 * origin on purpose: the rewrite proxies GitHub's callback back through here,
 * so the session cookie is set for this origin rather than for the API's.
 */
export const SIGN_IN_PATH = "/auth/github?web=1"
