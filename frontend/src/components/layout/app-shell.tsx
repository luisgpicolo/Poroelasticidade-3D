"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Sidebar } from "./sidebar";
import { StatusBar } from "./status-bar";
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
      <div className="flex h-screen flex-col">
        <div className="flex min-h-0 flex-1">
          <Sidebar />
          <main className="min-w-0 flex-1 overflow-y-auto p-6">
            {children}
          </main>
        </div>
        <StatusBar />
      </div>
    </CommandPalette>
  );
}
