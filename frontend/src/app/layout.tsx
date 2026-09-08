import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Space_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import "@/components/onboarding/guided-tour.css";
import { Providers } from "./providers";
import { ControlRoom } from "@/components/layout/control-room";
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

export const metadata: Metadata = {
  title: "Poro3D — 3D Poroelasticity",
  description:
    "3D poroelastic simulation platform with surrogate modeling and real-time visualization",
  // Browser translation rewrites React-owned nodes and can crash dynamic
  // controls with insertBefore/removeChild. Keep scientific readouts intact.
  other: { google: "notranslate" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" translate="no" className="notranslate">
      <body
        className={`${sansFont.variable} ${monoFont.variable} antialiased h-screen overflow-hidden`}
      >
        <ErrorBoundary name="Application">
          <Providers>
            <ControlRoom>{children}</ControlRoom>
          </Providers>
        </ErrorBoundary>
      </body>
    </html>
  );
}
