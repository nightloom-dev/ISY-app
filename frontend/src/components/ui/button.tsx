import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

// ISY overrides the shadcn defaults: token radius, no shadows, and an explicit
// transition property list (DESIGN_SYSTEM §7 forbids `transition: all`).
const buttonVariants = cva(
  "group/button inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-sm border border-transparent transition-[background-color,border-color,color,opacity] duration-fast ease-isy disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        ghost: "text-fg-muted hover:bg-hover hover:text-fg-strong active:bg-active",
        outline:
          "border-border-subtle text-fg-muted hover:border-border-default hover:text-fg active:bg-active",
      },
      size: {
        sm: "h-7 px-2.5 text-body",
        row: "h-7 w-full px-2.5 text-body",
        icon: "size-8",
        cell: "size-8",
      },
    },
    defaultVariants: {
      variant: "ghost",
      size: "sm",
    },
  }
)

function Button({
  className,
  variant,
  size,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
