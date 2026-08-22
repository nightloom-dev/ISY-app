/**
 * Per-request timestamp for the server components. Ages ("2h", "3d") have to be
 * resolved once on the server and handed to the client so hydration agrees.
 */
export function requestNow(): number {
  return Date.now()
}
