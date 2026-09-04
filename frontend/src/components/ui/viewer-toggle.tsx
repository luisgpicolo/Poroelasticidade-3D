"use client";

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface ViewerToggleProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  /** Optional leading icon (e.g. a lucide glyph at 14px). */
  icon?: ReactNode;
  /** Hide the LED indicator (for pure-action buttons like screenshot). */
  showLed?: boolean;
}

const ViewerToggle = forwardRef<HTMLButtonElement, ViewerToggleProps>(
  (
    { className, active = false, icon, showLed = true, children, ...props },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        aria-pressed={showLed ? active : undefined}
        // Camada leve do material único (globals.css §9). Alvo pequeno: sem
        // desfoque próprio, só borda com luz, véu e realce sob o ponteiro.
        data-liquid=""
        className={cn(
          "group inline-flex h-[26px] select-none items-center gap-[6px] whitespace-nowrap",
          "px-[10px] font-mono text-[10px] uppercase tracking-[0.06em]",
          "border-0 bg-transparent cursor-pointer",
          "text-[color:var(--text-tertiary,#8a8aa3)]",
          "hover:text-[color:var(--text-secondary,#b0b0c0)] hover:bg-[var(--bg-hover,#0f0f13)]",
          "focus-visible:outline-none focus-visible:text-[color:var(--text-primary,#f0f0f2)]",
          "focus-visible:shadow-[inset_0_0_0_1px_var(--accent-glow,rgba(45,212,191,0.22))]",
          active && "text-[color:var(--text-primary,#f0f0f2)]",
          className,
        )}
        {...props}
      >
        {showLed && (
          <span
            aria-hidden
            className={cn(
              "inline-block h-[5px] w-[5px] shrink-0 rounded-full",
              "transition-[background-color,box-shadow] duration-[var(--duration-fast,140ms)]",
              active
                ? "bg-[var(--accent-primary,#2dd4bf)] shadow-[0_0_6px_var(--accent-glow,rgba(45,212,191,0.22))]"
                : "bg-[var(--border-strong,#1e1e2c)]",
            )}
          />
        )}
        {icon && (
          <span aria-hidden className="inline-flex shrink-0 items-center">
            {icon}
          </span>
        )}
        {children}
      </button>
    );
  },
);

ViewerToggle.displayName = "ViewerToggle";

export { ViewerToggle };
export type { ViewerToggleProps };
