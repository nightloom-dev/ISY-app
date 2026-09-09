"use client"

import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react"

import { cn } from "@/lib/utils"

/**
 * True once 15% of the element has been crossed, and true for good after that:
 * the page's entrances all play once and never rewind.
 *
 * `reduce` is not handled here. `globals.css` pins everything carrying the
 * `reveal` class to its end state, which is the state on the first frame
 * rather than a faster way of arriving at it, and the observer below then runs
 * to no effect.
 */
export function useInView(ref: RefObject<HTMLElement | null>) {
  const [inView, setInView] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return

    const observer = new IntersectionObserver(
      ([entry]) => {
        // A block taller than ~6 viewports never reaches 0.15 of itself on
        // screen, and would stay hidden forever on the ratio alone. The second
        // test is the same line drawn against the viewport instead.
        const crossed =
          entry.intersectionRatio >= 0.15 ||
          entry.boundingClientRect.top < window.innerHeight * 0.85
        if (entry.isIntersecting && crossed) {
          setInView(true)
          observer.disconnect()
        }
      },
      { threshold: [0, 0.15] }
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])

  return inView
}

/**
 * The one entrance pattern on the page (`motion.md §1.2`): a block below the
 * first screen fades up 10px, once, when 15% of it has been crossed. Nothing
 * inside a block is staggered — a block is a section or one large object in
 * it, and it moves as a single thing.
 *
 * `--duration-enter` rather than `duration-*`: the `duration-fast/base` tokens
 * are not on Tailwind's `--transition-duration-*` namespace, so the utility of
 * that name resolves to nothing.
 */
export function Reveal({
  delay,
  className,
  children,
}: {
  delay?: number
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const shown = useInView(ref)

  return (
    <div
      ref={ref}
      style={{
        transitionDelay: delay ? `${delay}ms` : undefined,
        transform: shown ? undefined : "translateY(10px)",
      }}
      className={cn(
        "reveal transition-[opacity,transform] duration-[var(--duration-enter)] ease-isy",
        shown ? "opacity-100" : "opacity-0",
        className
      )}
    >
      {children}
    </div>
  )
}
