"use client";
import { useLayoutEffect, useRef } from "react";
import { useStageStore } from "@/lib/stores/stage";

/** Reserve real layout space for the persistent canvas without remounting it. */
export function StageWindow() {
  const ref = useRef<HTMLDivElement>(null);
  const setViewport = useStageStore((s) => s.setViewport);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const { left, top, width, height } = el.getBoundingClientRect();
      setViewport({ left, top, width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      setViewport(null);
    };
  }, [setViewport]);
  return (
    <div
      ref={ref}
      data-testid="stage-window"
      data-tour="result-view"
      data-guide="simulation-view"
      className="simulation-stage-window min-w-0"
      aria-label="3D simulation viewport"
    />
  );
}
