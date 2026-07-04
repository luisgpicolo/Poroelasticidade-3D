"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

/* ── Types ──────────────────────────────────────────────────────────── */

export type DeploymentMode = "local" | "tunnel" | "cloud";

interface DeploymentModeCtx {
  mode: DeploymentMode;
  setMode: (m: DeploymentMode) => void;
  backendUrl: string;
  solverLabel: string;
  routeLabel: string;
  /** Latência medida do último health check bem-sucedido (ms) — null se não houver medição para o modo atual. */
  healthLatencyMs: number | null;
}

const Ctx = createContext<DeploymentModeCtx>({
  mode: "cloud",
  setMode: () => {},
  backendUrl: "",
  solverLabel: "Detectando...",
  routeLabel: "",
  healthLatencyMs: null,
});

export const useDeploymentMode = () => useContext(Ctx);

/* ── Storage key ────────────────────────────────────────────────────── */

const LS_KEY = "poro3d_deployment_mode";

/* ── Provider ───────────────────────────────────────────────────────── */

export function DeploymentModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<DeploymentMode>("cloud");
  const [detected, setDetected] = useState(false);
  const [healthLatencyMs, setHealthLatencyMs] = useState<number | null>(null);
  const measuredRef = useRef<{ mode: DeploymentMode; ms: number } | null>(null);

  // Auto-detect on mount: try localhost:8000 first, then NEXT_PUBLIC_BACKEND_URL
  useEffect(() => {
    async function detect() {
      // 1. Try direct localhost (Docker running locally)
      try {
        const t0 = performance.now();
        const r = await fetch("http://localhost:8000/api/v1/health", { signal: AbortSignal.timeout(2000) });
        if (r.ok) {
          const ms = Math.round(performance.now() - t0);
          measuredRef.current = { mode: "local", ms };
          setHealthLatencyMs(ms);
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
          const t0 = performance.now();
          const r = await fetch(`${tunnelUrl}/api/v1/health`, {
            headers: { "ngrok-skip-browser-warning": "true" },
            signal: AbortSignal.timeout(3000),
          });
          if (r.ok) {
            const ms = Math.round(performance.now() - t0);
            measuredRef.current = { mode: "tunnel", ms };
            setHealthLatencyMs(ms);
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
    setHealthLatencyMs(
      measuredRef.current?.mode === m ? measuredRef.current.ms : null,
    );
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
    "Analítico (Terzaghi)";

  const routeLabel =
    mode === "local" ? "Browser -> localhost:8000 -> Celery -> Worker (DOLFINx)" :
    mode === "tunnel" ? `Browser -> Vercel -> ${tunnelUrl.replace("https://", "")} -> Docker -> Worker (DOLFINx)` :
    "Browser -> Vercel API Routes -> Terzaghi TypeScript";

  return (
    <Ctx.Provider value={{ mode, setMode, backendUrl, solverLabel, routeLabel, healthLatencyMs }}>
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
