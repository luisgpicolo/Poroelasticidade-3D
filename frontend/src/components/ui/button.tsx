"use client";

import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type ButtonVariant =
  | "primary"
  | "default"
  | "outline"
  | "ghost"
  | "danger"
  | "destructive";
type ButtonSize = "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

type ResolvedVariant = "primary" | "outline" | "ghost" | "danger";

function resolveVariant(variant: ButtonVariant): ResolvedVariant {
  if (variant === "default") return "primary";
  if (variant === "destructive") return "danger";
  return variant;
}

const variantClasses: Record<ResolvedVariant, string> = {
  primary: cn(
    "bg-[var(--accent-primary)] text-black font-semibold",
    "hover:bg-[var(--accent-hover)]",
    "active:bg-[var(--accent-pressed)]"
  ),
  outline: cn(
    "border border-[color:var(--border-default)] bg-transparent text-[color:var(--text-secondary)]",
    "hover:border-[color:var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[color:var(--text-primary)]",
    "active:bg-[var(--bg-active)]"
  ),
  ghost: cn(
    "bg-transparent text-[color:var(--text-secondary)]",
    "hover:bg-[var(--bg-hover)] hover:text-[color:var(--text-primary)]",
    "active:bg-[var(--bg-active)]"
  ),
  danger: cn(
    "bg-[var(--status-error)] text-black font-semibold",
    "hover:opacity-90",
    "active:opacity-100"
  ),
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-7 px-[10px] text-[12px]",
  md: "h-9 px-4 text-[13px]",
  lg: "h-11 px-6 text-[14px]",
};

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", ...props }, ref) => {
    return (
      <button
        ref={ref}
        className={cn(
          "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-md)] font-medium",
          "transition-[background-color,border-color,color,box-shadow,transform,opacity]",
          "duration-[var(--duration-fast,140ms)] ease-[var(--ease-standard,cubic-bezier(0.4,0,0.2,1))]",
          "active:translate-y-[1px]",
          "focus-visible:outline-none focus-visible:shadow-[0_0_0_3px_var(--accent-glow)]",
          "disabled:pointer-events-none disabled:border-[color:var(--border-subtle)] disabled:bg-[var(--bg-elevated)] disabled:text-[color:var(--text-disabled)] disabled:shadow-none",
          sizeClasses[size],
          variantClasses[resolveVariant(variant)],
          className
        )}
        {...props}
      />
    );
  }
);

Button.displayName = "Button";

export { Button };
export type { ButtonProps, ButtonVariant, ButtonSize };
