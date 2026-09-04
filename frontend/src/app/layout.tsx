import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Space_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";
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
  title: "Poroelasticidade 3D",
  description:
    "3D poroelastic simulation platform with surrogate modeling and real-time visualization",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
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
