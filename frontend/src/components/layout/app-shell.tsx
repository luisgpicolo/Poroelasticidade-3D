"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Sidebar } from "./sidebar";
import { CommandPalette } from "@/components/command-palette";

/** Matches /simulations/<id> but NOT /simulations or /simulations/new */
function isViewerPage(pathname: string): boolean {
  const segments = pathname.split("/").filter(Boolean);
  return (
    segments.length >= 2 &&
    segments[0] === "simulations" &&
    segments[1] !== "new"
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  if (isViewerPage(pathname)) {
    return (
      <CommandPalette>
        {children}
      </CommandPalette>
    );
  }

  return (
    <CommandPalette>
      <div style={{ display: "flex", height: "100vh" }}>
        <Sidebar />
        <main
          style={{
            flex: 1,
            overflowY: "auto",
            padding: 24,
            minWidth: 0,
          }}
        >
          {children}
        </main>
      </div>
    </CommandPalette>
  );
}
