import { cn } from "@/lib/utils"

/**
 * Exported from the design source as a single evenodd path (Figma Union), so
 * the counterforms are holes in one shape rather than stacked paths. The
 * stroke weight is geometry, not an attribute: the export came at 12 units to
 * sit level with the bold wordmark beside it. Regenerating it by hand means
 * moving every coordinate, so change it in the design source and re-export.
 *
 * The viewBox is cropped to the artwork rather than to the exported frame: the
 * slanted stem is capped perpendicular, so its tips overshoot the frame at
 * this weight and a 0..156 box would both clip them and offset the mark.
 *
 * The mark is taller than it is wide - call sites size it with `h-*`, never
 * `size-*`, which would squash it.
 */
export function IsyMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 -0.1743 100 155.4557"
      fill="currentColor"
      aria-hidden
      className={cn("h-5 w-auto", className)}
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M62.9771 0.8716L60.6606 27.3486H100V127.3486H51.9116L49.4678 155.2814L37.5134 154.2356L39.8658 127.3486H0V27.3486H48.6148L51.0228 -0.1743ZM52.9615 115.3486H88V39.3486H59.6107ZM12 115.3486H40.9157L47.5649 39.3486H12Z"
      />
    </svg>
  )
}
