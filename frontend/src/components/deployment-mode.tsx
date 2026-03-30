"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

/* ── Types ──────────────────────────────────────────────────────────── */

export type DeploymentMode = "local" | "tunnel" | "cloud";

interface DeploymentModeCtx {
  mode: DeploymentMode;
  setMode: (m: DeploymentMode) => void;
  backendUrl: string;
  solverLabel: string;
  routeLabel: string;
}

const Ctx = createContext<DeploymentModeCtx>({
  mode: "cloud",
  setMode: () => {},
  backendUrl: "",
  solverLabel: "Detectando...",
  routeLabel: "",
});

export const useDeploymentMode = () => useContext(Ctx);

/* ── Storage key ────────────────────────────────────────────────────── */

const LS_KEY = "poro3d_deployment_mode";

/* ── Provider ───────────────────────────────────────────────────────── */

export function DeploymentModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<DeploymentMode>("cloud");
  const [detected, setDetected] = useState(false);

  // Auto-detect on mount: try localhost:8000 first, then NEXT_PUBLIC_BACKEND_URL
  useEffect(() => {
    async function detect() {
      // 1. Try direct localhost (Docker running locally)
      try {
        const r = await fetch("http://localhost:8000/api/v1/health", { signal: AbortSignal.timeout(2000) });
        if (r.ok) {
          setModeState("local");
          localStorage.setItem(LS_KEY, "local");
          setDetected(true);
          return;
        }
      } catch { /* not available */ }

      // 2. Try NEXT_PUBLIC_BACKEND_URL (ngrok tunnel)
      const tunnelUrl = process.env.NEXT_PUBLIC_BACKEND_URL;
      if (tunnelUrl) {
        try {
          const r = await fetch(`${tunnelUrl}/api/v1/health`, {
            headers: { "ngrok-skip-browser-warning": "true" },
            signal: AbortSignal.timeout(3000),
          });
          if (r.ok) {
            setModeState("tunnel");
            localStorage.setItem(LS_KEY, "tunnel");
            setDetected(true);
            return;
          }
        } catch { /* not available */ }
      }

      // 3. Fallback: cloud mode (Next.js API routes with in-memory stores)
      setModeState("cloud");
      localStorage.setItem(LS_KEY, "cloud");
      setDetected(true);
    }

    detect();
  }, []);

  const setMode = (m: DeploymentMode) => {
    setModeState(m);
    localStorage.setItem(LS_KEY, m);
  };

  const tunnelUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "";

  const backendUrl =
    mode === "local" ? "http://localhost:8000" :
    mode === "tunnel" ? tunnelUrl :
    "";

  const solverLabel =
    mode === "local" ? "FEniCSx (Docker Local)" :
    mode === "tunnel" ? "FEniCSx (Docker via Tunnel)" :
    "Analitico (Terzaghi)";

  const routeLabel =
    mode === "local" ? "Browser -> localhost:8000 -> Celery -> Worker (DOLFINx)" :
    mode === "tunnel" ? `Browser -> Vercel -> ${tunnelUrl.replace("https://", "")} -> Docker -> Worker (DOLFINx)` :
    "Browser -> Vercel API Routes -> Terzaghi TypeScript";

  return (
    <Ctx.Provider value={{ mode, setMode, backendUrl, solverLabel, routeLabel }}>
      {children}
    </Ctx.Provider>
  );
}

/* ── Banner ─────────────────────────────────────────────────────────── */

export function DeploymentModeBanner() {
  const { solverLabel } = useDeploymentMode();

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "6px 12px",
        background: "rgba(34,197,94,0.08)",
        borderBottom: "1px solid rgba(34,197,94,0.2)",
        fontSize: 11,
        fontFamily: "var(--font-mono, monospace)",
        color: "var(--text-secondary, #a0a0b0)",
        flexShrink: 0,
      }}
    >
      <span style={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.05em" }}>
        {solverLabel}
      </span>
    </div>
  );
}
