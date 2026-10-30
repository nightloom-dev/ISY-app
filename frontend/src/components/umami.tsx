declare global {
  interface Window {
    umami?: { track: (event: string, data?: Record<string, string>) => void }
  }
}

/**
 * Umami, on the public pages only — see `(site)/layout.tsx` for why the
 * boundary is a route group and not a setting in their dashboard.
 *
 * `UMAMI_WEBSITE_ID` is read wherever this renders, which is both build and
 * request time, and the Dockerfile declares the same build arg in two stages
 * because of it. Almost every page in this group is prerendered (`○` in the
 * build output), so the tag is baked into static HTML by `next build` — which
 * is why the value cannot be a container-only variable. `/signin` is the
 * exception: it awaits `searchParams` for `returnTo`, `error` and `ref`, which
 * makes the whole route dynamic (`ƒ`), and it is the last page before an
 * account, so dropping it would cut the funnel one step short of the thing
 * being measured. Unset means no tag at all, which is what local development
 * and a preview deploy want.
 *
 * The key on the product side is runtime only, because those screens are
 * dynamic anyway — see `(app)/layout.tsx`.
 *
 * Requests go through `/um` rather than at the instance directly, and here that
 * is not only the usual dodge around blockers — the audience is developers, so
 * the share of them running one is the high end of the range. Umami is
 * self-hosted inside the compose network (`docker-compose.prod.yml`), where a
 * browser cannot reach it at all, so the two paths Caddy maps onto it are the
 * only road; `Caddyfile` carries why they live there and not in
 * `next.config.ts`. The script derives its collect endpoint from its own `src`,
 * so loading it from `/um/script.js` is what sends events to `/um/api/send`; no
 * `data-host-url` is needed, and setting one would point the browser back at a
 * hostname only the compose network resolves. The visitor address it hashes
 * into a daily id comes from `cf-connecting-ip`, which Cloudflare sets and
 * nothing on the way strips — Umami prefers that header over
 * `x-forwarded-for`, which is the one Caddy overwrites with its own peer to
 * stop it being spoofed.
 *
 * Query strings stay out of what is recorded (`data-exclude-search`). On the
 * way into `isy init` a signed-out browser lands on `/signin?returnTo=…`, and
 * that `returnTo` carries the pairing code a key is claimed with — while the
 * dashboard's share link lets anyone holding it read every recorded URL.
 */
export function UmamiScript() {
  const websiteId = process.env.UMAMI_WEBSITE_ID
  if (!websiteId) return null

  return <script defer src="/um/script.js" data-website-id={websiteId} data-exclude-search="true" />
}

/**
 * The one event the landing sends by hand. The other thing worth counting is
 * the GitHub App button, and that one leaves the site: Umami has no equivalent
 * of an `outboundLinks` switch, so it is a `data-umami-event` attribute on the
 * anchor itself (`landing/section-09.tsx`, `InstallApp` in `/docs`) rather than
 * a call from here. The beta button navigates to `/signin`, which is a page in
 * this group and counts itself.
 *
 * A no-op when the tag was never rendered, which is every product screen and
 * every environment without `UMAMI_WEBSITE_ID`.
 *
 * ponytail: unlike Plausible's install snippet, Umami ships no queue stub, so a
 * click landing before the deferred script has loaded is dropped rather than
 * replayed. Upgrade if it ever shows up as a hole in the numbers: buffer into an
 * array here and flush it on load.
 */
export function umamiEvent(event: string): void {
  window.umami?.track(event)
}
