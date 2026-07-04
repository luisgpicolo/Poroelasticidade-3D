import { type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface SciValueProps extends HTMLAttributes<HTMLSpanElement> {
  symbol?: string;
  value: ReactNode;
  unit?: string;
}

function SciValue({ symbol, value, unit, className, ...props }: SciValueProps) {
  return (
    <span
      className={cn("inline-flex items-baseline gap-1", className)}
      {...props}
    >
      {symbol && (
        <>
          <em className="italic text-[color:var(--text-secondary)]">
            {symbol}
          </em>
          <span
            aria-hidden="true"
            className="text-[color:var(--text-tertiary)]"
          >
            =
          </span>
        </>
      )}
      <span className="font-mono tabular-nums text-[color:var(--text-primary)]">
        {value}
      </span>
      {unit && (
        <span className="font-mono text-[10px] text-[color:var(--text-tertiary)]">
          {unit}
        </span>
      )}
    </span>
  );
}

export { SciValue };
export type { SciValueProps };
