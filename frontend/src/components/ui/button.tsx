"use client";

import { forwardRef, type ButtonHTMLAttributes, type CSSProperties } from "react";
import { cn } from "@/lib/utils";

type ButtonVariant = "default" | "outline" | "ghost" | "destructive";
type ButtonSize = "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const variantStyles: Record<ButtonVariant, CSSProperties> = {
  default: {
    backgroundColor: 'var(--accent-primary)',
    color: '#ffffff',
  },
  outline: {
    backgroundColor: 'transparent',
    border: '1px solid var(--border-default)',
    color: 'var(--text-secondary)',
  },
  ghost: {
    backgroundColor: 'transparent',
    color: 'var(--text-secondary)',
  },
  destructive: {
    backgroundColor: 'var(--status-error)',
    color: '#ffffff',
  },
};

const variantHoverStyles: Record<ButtonVariant, CSSProperties> = {
  default: {
    backgroundColor: 'var(--accent-hover)',
  },
  outline: {
    backgroundColor: 'var(--bg-hover)',
    color: 'var(--text-primary)',
  },
  ghost: {
    backgroundColor: 'var(--bg-hover)',
    color: 'var(--text-primary)',
  },
  destructive: {
    opacity: 0.9,
  },
};

const sizeMap: Record<ButtonSize, { height: number; fontSize: number; padding: string }> = {
  sm: { height: 28, fontSize: 12, padding: '0 10px' },
  md: { height: 36, fontSize: 13, padding: '0 16px' },
  lg: { height: 44, fontSize: 14, padding: '0 24px' },
};

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "md", disabled, style, onMouseEnter, onMouseLeave, ...props }, ref) => {
    const sizeConfig = sizeMap[size];
    const baseStyle: CSSProperties = {
      height: sizeConfig.height,
      fontSize: sizeConfig.fontSize,
      padding: sizeConfig.padding,
      ...variantStyles[variant],
      ...style,
    };

    return (
      <button
        ref={ref}
        className={cn(
          "inline-flex items-center justify-center gap-2 rounded-md font-medium",
          "transition-all duration-150",
          "focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--accent-primary)]",
          "disabled:pointer-events-none disabled:opacity-50",
          className
        )}
        style={baseStyle}
        disabled={disabled}
        onMouseEnter={(e) => {
          if (!disabled) {
            const hoverStyles = variantHoverStyles[variant];
            Object.assign(e.currentTarget.style, hoverStyles);
          }
          onMouseEnter?.(e);
        }}
        onMouseLeave={(e) => {
          if (!disabled) {
            const restoreStyles = variantStyles[variant];
            Object.assign(e.currentTarget.style, restoreStyles);
            if (style) Object.assign(e.currentTarget.style, style);
          }
          onMouseLeave?.(e);
        }}
        {...props}
      />
    );
  }
);

Button.displayName = "Button";

export { Button };
export type { ButtonProps, ButtonVariant, ButtonSize };
