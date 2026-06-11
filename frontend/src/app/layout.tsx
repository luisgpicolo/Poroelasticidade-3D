import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Space_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBoundary } from "@/components/error-boundary";

// Identity typography (see frontend/DESIGN.md): Space Grotesk gives the UI a
// technical-geometric voice (instrument-panel feel) instead of the generic
// Inter default; JetBrains Mono carries all numeric/data readouts.
const sansFont = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const monoFont = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

// Import module stores to initialize cross-module event listeners
import "@/modules/visualization-3d/store";
import "@/modules/analytics-dashboard/store";

export const metadata: Metadata = {
  title: "Poroelasticidade 3D",
  description:
    "3D poroelastic simulation platform with surrogate modeling and real-time visualization",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body
        style={{ fontFamily: "var(--font-sans)" }}
        className={`${sansFont.variable} ${monoFont.variable} antialiased h-screen overflow-hidden`}
      >
        <ErrorBoundary name="Application">
          <Providers>
            <AppShell>{children}</AppShell>
          </Providers>
        </ErrorBoundary>
      </body>
    </html>
  );
}
