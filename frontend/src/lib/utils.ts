import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

/**
 * `text-*` is two namespaces at once — the `--text-*` sizes and the `--color-*`
 * colours — and tailwind-merge only recognises the ones Tailwind ships with.
 * Handed `text-body text-fg-strong` it reads both as the same conflict group
 * and keeps the last, so every `cn()` that set a size and a colour together
 * silently lost one of them: claims rendered at the inherited `fg` grey, and
 * `text-code` / `text-meta` fell back to the body size.
 *
 * ponytail: the two scales are told apart by name — the product sizes are
 * exactly meta/code/body/display, the landing sizes are everything under `l-`,
 * and no colour token is spelled either way. A colour named `l-…` would break
 * it; the alternative is a second copy of `globals.css` kept by hand here.
 */
const isFontSize = (value: string) => /^(?:meta|code|body|display|l-)/.test(value)

/**
 * The same blind spot on the spacing scale: `mb-l-block mb-l-stack` is one
 * conflict, but tailwind-merge knows nothing of `--spacing-l-*` and kept both,
 * leaving the winner to whichever rule Tailwind happened to emit last. Every
 * `<Claim className="mb-l-stack">` on the landing was a coin flip because of it.
 */
const isLandingSpacing = (value: string) => value.startsWith("l-")

const SPACING_GROUPS = [
  "m", "mx", "my", "mt", "mr", "mb", "ml",
  "p", "px", "py", "pt", "pr", "pb", "pl",
  "gap", "gap-x", "gap-y",
] as const

const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: [isFontSize] }],
      ...Object.fromEntries(
        SPACING_GROUPS.map((group) => [group, [{ [group]: [isLandingSpacing] }]])
      ),
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
