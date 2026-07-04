import { type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type KbdProps = HTMLAttributes<HTMLElement>;

function Kbd({ className, ...props }: KbdProps) {
  return (
    <kbd
      className={cn(
        "inline-flex min-w-4 items-center justify-center rounded-[var(--radius-sm)] border border-[color:var(--border-default)] bg-[var(--bg-elevated)] px-[5px] py-px font-mono text-[10px] leading-[14px] text-[color:var(--text-tertiary)]",
        className
      )}
      {...props}
    />
  );
}

export { Kbd };
export type { KbdProps };
