import { Children, Fragment, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type StatVariant = "default" | "ribbon";

interface StatProps extends HTMLAttributes<HTMLDivElement> {
  label: string;
  value: ReactNode;
  unit?: string;
  variant?: StatVariant;
}

function Stat({
  label,
  value,
  unit,
  variant = "default",
  className,
  ...props
}: StatProps) {
  if (variant === "ribbon") {
    return (
      <div
        className={cn("inline-flex items-baseline gap-[6px]", className)}
        {...props}
      >
        <span className="font-mono text-[10px] uppercase tracking-[var(--tracking-label,0.08em)] text-[color:var(--text-tertiary)]">
          {label}
        </span>
        <span className="font-mono text-[13px] font-semibold tabular-nums text-[color:var(--text-primary)]">
          {value}
        </span>
        {unit && (
          <span className="font-mono text-[10px] text-[color:var(--text-tertiary)]">
            {unit}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col gap-1", className)} {...props}>
      <span className="font-mono text-[10px] uppercase tracking-[var(--tracking-label,0.08em)] text-[color:var(--text-tertiary)]">
        {label}
      </span>
      <span className="inline-flex items-baseline gap-[6px]">
        <span className="font-mono text-[22px] font-semibold leading-[var(--leading-tight,1.25)] tabular-nums text-[color:var(--text-primary)]">
          {value}
        </span>
        {unit && (
          <span className="font-mono text-[12px] text-[color:var(--text-tertiary)]">
            {unit}
          </span>
        )}
      </span>
    </div>
  );
}

interface StatRibbonProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

function StatRibbon({ children, className, ...props }: StatRibbonProps) {
  const items = Children.toArray(children);
  return (
    <div
      className={cn("flex flex-wrap items-baseline gap-x-3 gap-y-1", className)}
      {...props}
    >
      {items.map((child, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <span
              aria-hidden="true"
              className="font-mono text-[12px] text-[color:var(--text-disabled)]"
            >
              ·
            </span>
          )}
          {child}
        </Fragment>
      ))}
    </div>
  );
}

export { Stat, StatRibbon };
export type { StatProps, StatVariant, StatRibbonProps };
