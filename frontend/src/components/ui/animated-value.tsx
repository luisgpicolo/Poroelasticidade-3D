"use client";

import { useEffect, useRef, useState } from "react";
import { animate, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";

interface AnimatedValueProps {
  value: number;
  format?: (value: number) => string;
  /** Duração em ms (máx. 300) */
  duration?: number;
  className?: string;
}

function decimalsOf(n: number): number {
  if (!Number.isFinite(n) || Number.isInteger(n)) return 0;
  const text = String(n);
  const dot = text.indexOf(".");
  if (dot === -1 || text.includes("e") || text.includes("E")) return 0;
  return Math.min(text.length - dot - 1, 6);
}

function AnimatedValue({
  value,
  format,
  duration = 300,
  className,
}: AnimatedValueProps) {
  const reducedMotion = useReducedMotion();
  const [display, setDisplay] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    if (reducedMotion || !Number.isFinite(value)) {
      latest.current = value;
      setDisplay(value);
      return;
    }
    const controls = animate(latest.current, value, {
      duration: Math.min(duration, 300) / 1000,
      ease: "easeOut",
      onUpdate: (v) => {
        latest.current = v;
        setDisplay(v);
      },
    });
    return () => controls.stop();
  }, [value, duration, reducedMotion]);

  const fmt = format ?? ((v: number) => v.toFixed(decimalsOf(value)));

  return (
    <span className={cn("font-mono tabular-nums", className)}>
      {fmt(display)}
    </span>
  );
}

export { AnimatedValue };
export type { AnimatedValueProps };
