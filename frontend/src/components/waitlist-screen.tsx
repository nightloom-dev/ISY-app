import { AutoRefresh } from "@/components/auto-refresh"

/**
 * What a signed-in account on the waitlist sees instead of a product screen.
 * The poll is what lets it in: once it is admitted, the next refresh gets data
 * instead of a 403 and the real page renders in its place.
 */
export function WaitlistScreen() {
  return (
    <main className="flex h-full items-center justify-center p-8">
      <div className="flex max-w-md flex-col items-center gap-2 rounded-md border border-border-subtle p-8 text-center">
        <p className="text-body text-fg">You are on the waitlist</p>
        <p className="text-meta text-fg-muted">
          Your GitHub account is signed in. This page opens by itself once access is
          granted. Run <code className="font-mono text-fg">isy init</code> meanwhile:
          sessions upload from the moment access opens.
        </p>
      </div>
      <AutoRefresh seconds={30} />
    </main>
  )
}
