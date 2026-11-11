import type { ReactNode } from "react"

import { UmamiScript } from "@/components/umami"

/**
 * The public half of the site: the landing, the plans, the docs, the two legal
 * documents and the sign-in. It has no chrome of its own - every page here
 * brings its own `TopBar` and `Footer` - so the group exists for one reason:
 * it is the only place a script can be hung that runs on the public pages and
 * on nothing else.
 *
 * That boundary is not tidiness. A report lives at `/pr/<analysisId>` and is
 * readable by whoever holds the link; measuring it would hand that link to the
 * analytics store as a page path. Umami has no per-path exclusion at all - the
 * closest thing, `data-domains`, decides by host - so the split has to be here,
 * in which layout the tag is rendered from.
 */
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <UmamiScript />
      {children}
    </>
  )
}
