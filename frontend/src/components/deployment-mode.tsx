"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

/* ── Types ──────────────────────────────────────────────────────────── */

export type DeploymentMode = "local" | "cloud";

interface DeploymentModeCtx {
  mode: DeploymentMode;
  setMode: (m: DeploymentMode) => void;
  backendUrl: string | null;
  solverLabel: string;
}

const Ctx = createContext<DeploymentModeCtx>({
  mode: "cloud",
  setMode: () => {},
  backendUrl: null,
  solverLabel: "Analítico (Terzaghi)",
});

export const useDeploymentMode = () => useContext(Ctx);

/* ── Storage key ────────────────────────────────────────────────────── */

const LS_KEY = "poro3d_deployment_mode";

/* ── Provider ───────────────────────────────────────────────────────── */

export function DeploymentModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<DeploymentMode>("cloud");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem(LS_KEY);
    if (saved === "local" || saved === "cloud") setModeState(saved);
    setMounted(true);
  }, []);

  const setMode = (m: DeploymentMode) => {
    setModeState(m);
    localStorage.setItem(LS_KEY, m);
  };

  const backendUrl = mode === "local" ? "http://localhost:8000" : null;
  const solverLabel =
    mode === "local"
      ? "FEniCSx (Docker)"
      : "Analítico (Terzaghi)";

  if (!mounted) return null;

  return (
    <Ctx.Provider value={{ mode, setMode, backendUrl, solverLabel }}>
      {children}
    </Ctx.Provider>
  );
}

/* ── Banner ─────────────────────────────────────────────────────────── */

export function DeploymentModeBanner() {
  const { mode, setMode, solverLabel } = useDeploymentMode();

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "6px 12px",
        background: mode === "local" ? "rgba(34,197,94,0.08)" : "rgba(59,130,246,0.08)",
        borderBottom: `1px solid ${mode === "local" ? "rgba(34,197,94,0.2)" : "rgba(59,130,246,0.2)"}`,
        fontSize: 11,
        fontFamily: "var(--font-mono, monospace)",
        color: "var(--text-secondary, #a0a0b0)",
        flexShrink: 0,
      }}
    >
      <span style={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.05em" }}>
        {mode === "local" ? "🖥 Local" : "☁ Cloud"}
      </span>
      <span style={{ color: "var(--text-tertiary, #606070)" }}>|</span>
      <span>Solver: <strong style={{ color: mode === "local" ? "#22c55e" : "#3b82f6" }}>{solverLabel}</strong></span>
      <span style={{ color: "var(--text-tertiary, #606070)" }}>|</span>
      <button
        onClick={() => setMode(mode === "local" ? "cloud" : "local")}
        style={{
          fontSize: 10,
          padding: "2px 8px",
          borderRadius: 4,
          border: "1px solid var(--border-subtle, #1e1e2a)",
          background: "transparent",
          color: "var(--text-secondary, #a0a0b0)",
          cursor: "pointer",
          fontFamily: "var(--font-mono, monospace)",
        }}
      >
        Alternar para {mode === "local" ? "Cloud" : "Local (Docker)"}
      </button>
    </div>
  );
}
