import type { Metadata } from "next"

export const metadata: Metadata = {
  title: "Support — ISY",
}

export default function SupportPage() {
  return (
    <div className="flex min-h-full">
      <div className="min-w-0 flex-1 px-8 py-6">
        <div className="flex max-w-260 flex-col gap-6">
          <header className="flex items-center justify-between">
            <h1 className="text-display font-semibold text-fg-strong">
              Support
            </h1>
          </header>

          <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-border-subtle p-12 text-center">
            <p className="text-body font-medium text-fg">
              Need help or have questions?
            </p>
            <p className="text-meta text-fg-muted">
              Support features and documentation are coming soon.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
