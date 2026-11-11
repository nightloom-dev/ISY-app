/**
 * What stands in while a product screen's data is in flight.
 *
 * Every screen behind the rail loads from the API on the server - the triage
 * page from five endpoints at once - and until now a navigation between them
 * showed nothing at all. The shape is deliberately the shape they share (a
 * title, then rows) rather than a replica of any one of them: a skeleton that
 * guesses wrong reads worse than one that only promises a page is coming.
 *
 * It covers the pages, not the group's layout: Next puts the boundary around a
 * segment's children, and `(app)/layout.tsx` awaits `/api/v1/system` above it.
 * A cold load still waits on that one request before anything paints. Moving
 * the rail's own fetch into a boundary of its own is what would close that, and
 * it is a change to the rail rather than to the sign-in.
 */
export default function AppLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading"
      className="flex min-h-full animate-pulse-slow flex-col gap-6 bg-canvas px-8 py-6"
    >
      <div className="skeleton-line w-40" />
      <div className="flex flex-col gap-3">
        {[0, 1, 2, 3, 4].map((row) => (
          <div
            key={row}
            className="flex h-16 items-center gap-4 rounded-md border border-border-subtle px-4"
          >
            <div className="skeleton-line w-24 shrink-0" />
            <div className="skeleton-line w-full max-w-120" />
          </div>
        ))}
      </div>
    </div>
  )
}
