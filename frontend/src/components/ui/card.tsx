import { forwardRef, type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type CardVariant = "panel" | "readout" | "elevated";

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
  interactive?: boolean;
}

const variantClasses: Record<CardVariant, string> = {
  panel: "bg-[var(--bg-surface)] border-[color:var(--border-subtle)]",
  readout: "bg-[var(--bg-viewport)] border-[color:var(--border-default)]",
  elevated: cn(
    "bg-[var(--bg-elevated)] border-[color:var(--border-default)]",
    "shadow-[var(--surface-inset-light,inset_0_1px_0_rgba(255,255,255,0.03)),var(--shadow-md)]"
  ),
};

const Card = forwardRef<HTMLDivElement, CardProps>(
  ({ className, variant = "panel", interactive = false, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          "rounded-[var(--radius-lg)] border p-4",
          variantClasses[variant],
          interactive && "card-interactive cursor-pointer",
          className
        )}
        {...props}
      />
    );
  }
);

Card.displayName = "Card";

export { Card };
export type { CardProps, CardVariant };
