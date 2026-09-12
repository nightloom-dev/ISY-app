"use client"

import { useState } from "react"

export interface AccountAvatarProps {
  src: string
  login: string
  size?: number
}

/**
 * The GitHub picture, addressed by numeric id (`account.ts:avatarUrl`) so it
 * survives a rename. Nothing about it is stored — this is the only request, and
 * the browser makes it.
 *
 * A plain `<img>` rather than `next/image`: the optimiser would need
 * `images.remotePatterns` for avatars.githubusercontent.com and would have to
 * be shipped inside the standalone build, all to resize one 56px square.
 *
 * Client-side for one reason — the fallback needs `onError`. GitHub serves a
 * picture for every account, but a blocked third-party request is ordinary, and
 * a broken-image glyph next to the login is worse than the initial.
 */
export function AccountAvatar({ src, login, size = 56 }: AccountAvatarProps) {
  const [failed, setFailed] = useState(false)

  if (failed) {
    return (
      <span
        aria-hidden
        style={{ width: size, height: size }}
        className="flex shrink-0 items-center justify-center rounded-full border border-border-default bg-raised text-display font-semibold text-fg-muted"
      >
        {login.slice(0, 1).toUpperCase()}
      </span>
    )
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- see above: no optimiser for one avatar.
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      onError={() => setFailed(true)}
      className="shrink-0 rounded-full border border-border-default bg-raised"
    />
  )
}
