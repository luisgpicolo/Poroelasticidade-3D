import { type CSSProperties, type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

interface SpinnerProps extends HTMLAttributes<HTMLSpanElement> {
  size?: number;
  label?: string;
}

function Spinner({
  size = 24,
  label = "Carregando…",
  className,
  style,
  ...props
}: SpinnerProps) {
  const borderWidth = size >= 36 ? 4 : size >= 22 ? 3 : 2;
  const spinnerStyle: CSSProperties = {
    width: size,
    height: size,
    borderWidth,
    borderStyle: "solid",
    borderColor: "var(--border-subtle)",
    borderTopColor: "var(--status-running)",
    ...style,
  };
  return (
    <span
      role="status"
      aria-label={label}
      className={cn(
        "inline-block shrink-0 rounded-full animate-[spin_0.8s_linear_infinite]",
        className
      )}
      style={spinnerStyle}
      {...props}
    />
  );
}

interface SkeletonProps extends HTMLAttributes<HTMLSpanElement> {
  width?: number | string;
  height?: number | string;
}

function Skeleton({
  width = "100%",
  height = 12,
  className,
  style,
  ...props
}: SkeletonProps) {
  const skeletonStyle: CSSProperties = {
    width,
    height,
    background:
      "linear-gradient(90deg, var(--bg-surface) 25%, var(--bg-elevated) 50%, var(--bg-surface) 75%)",
    backgroundSize: "200% 100%",
    ...style,
  };
  return (
    <span
      aria-hidden="true"
      className={cn(
        "block rounded-[var(--radius-sm)] animate-[shimmer_1.6s_linear_infinite]",
        className
      )}
      style={skeletonStyle}
      {...props}
    />
  );
}

export { Spinner, Skeleton };
export type { SpinnerProps, SkeletonProps };
