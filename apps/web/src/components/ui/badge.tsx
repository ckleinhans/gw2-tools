import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium [&_svg]:size-3 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        outline: "text-foreground",
        warning:
          "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      },
      // Short status badges (e.g. event "On now") never wrap or shrink
      // in a flex row; longer badges keep the wrapping default.
      nowrap: {
        true: "shrink-0 whitespace-nowrap",
        false: "",
      },
    },
    defaultVariants: { variant: "default", nowrap: false },
  },
);

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, nowrap, ...props }: BadgeProps) {
  return (
    <span
      className={cn(badgeVariants({ variant, nowrap }), className)}
      {...props}
    />
  );
}
