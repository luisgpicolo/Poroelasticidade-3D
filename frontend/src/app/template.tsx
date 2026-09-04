"use client";

import type { ReactNode } from "react";

export default function Template({ children }: { children: ReactNode }) {
  // Keep server-rendered content visible while client scripts and WebGL load.
  // The hero owns its entrance animation; a hidden route wrapper hides its fallback too.
  return <div className="h-full">{children}</div>;
}
