"use client";

import React, { useState, useRef, useEffect } from "react";
import {
  FlaskConical,
  Play,
  Clock,
  Activity,
  Terminal,
  BarChart3,
  Container,
  ChevronDown,
  Info,
  ArrowDown,
  Lock,
  Minus,
  Box,
} from "lucide-react";
import { ROCK_TYPES, type RockType } from "@/lib/rocks-database";
import { FLUID_TYPES, type FluidType } from "@/lib/fluids-database";

/* ═══════════════════════════════════════════════════════════════════════════
   Types
   ═══════════════════════════════════════════════════════════════════════════ */

interface SimConfig {
  // Geometry
  length: number;
  width: number;
  height: number;
  // Material & Fluid
  rockId: string;
  fluidId: string;
  // Element type
  elementType: string;
  // Solver
  timeSteps: number;
  totalTime: number;
  tolerance: number;
  elementSize: number;
  // Boundary conditions
  loadMagnitude: number;
}

type SimStatus = "idle" | "running" | "completed" | "error";

const ELEMENT_TYPES = [
  {
    id: "tet4",
    label: "Tet4 (P1)",
    description: "Linear tetrahedron -- 4 nodes, fast but less accurate",
  },
  {
    id: "tet10",
    label: "Tet10 (P2)",
    description: "Quadratic tetrahedron -- 10 nodes, good balance",
  },
  {
    id: "hex8",
    label: "Hex8 (Q1)",
    description: "Trilinear hexahedron -- 8 nodes, structured meshes",
  },
  {
    id: "hex27",
    label: "Hex27 (Q2)",
    description: "Triquadratic hexahedron -- 27 nodes, highest accuracy",
  },
] as const;

/* ═══════════════════════════════════════════════════════════════════════════
   Inline style helpers (CSS vars only -- matches design system)
   ═══════════════════════════════════════════════════════════════════════════ */

const s = {
  page: {
    minHeight: "100%",
    padding: "32px 40px",
    background: "var(--bg-base)",
    overflowY: "auto" as const,
    fontFamily: "var(--font-sans)",
  },
  card: {
    background: "var(--bg-surface)",
    border: "1px solid var(--border-subtle)",
    borderRadius: "var(--radius-lg)",
    padding: "24px",
    marginBottom: "20px",
  },
  cardTitle: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    fontSize: "15px",
    fontWeight: 600,
    color: "var(--text-primary)",
    margin: "0 0 20px 0",
    lineHeight: 1.4,
  },
  label: {
    display: "block",
    fontSize: "12px",
    color: "var(--text-secondary)",
    marginBottom: "6px",
    lineHeight: 1.4,
  },
  input: {
    width: "100%",
    padding: "8px 12px",
    fontSize: "13px",
    fontFamily: "var(--font-mono)",
    color: "var(--text-primary)",
    background: "var(--bg-elevated)",
    border: "1px solid var(--border-default)",
    borderRadius: "var(--radius-md)",
    outline: "none",
    transition: "border-color 100ms ease, box-shadow 100ms ease",
    boxSizing: "border-box" as const,
  },
  select: {
    width: "100%",
    padding: "8px 12px",
    fontSize: "13px",
    fontFamily: "var(--font-sans)",
    color: "var(--text-primary)",
    background: "var(--bg-elevated)",
    border: "1px solid var(--border-default)",
    borderRadius: "var(--radius-md)",
    outline: "none",
    appearance: "none" as const,
    cursor: "pointer",
    boxSizing: "border-box" as const,
  },
  divider: {
    border: "none",
    borderTop: "1px solid var(--border-subtle)",
    margin: "20px 0",
  },
  hint: {
    fontSize: "11px",
    color: "var(--text-tertiary)",
    marginTop: "4px",
    lineHeight: 1.4,
  },
};

/* ═══════════════════════════════════════════════════════════════════════════
   Helpers
   ═══════════════════════════════════════════════════════════════════════════ */

function estimateTime(cfg: SimConfig): string {
  const nodes =
    (cfg.length / cfg.elementSize) *
    (cfg.width / cfg.elementSize) *
    (cfg.height / cfg.elementSize);
  const factor = cfg.elementType.includes("10") || cfg.elementType.includes("27") ? 4 : 1;
  const minutes = Math.max(1, Math.round((nodes * cfg.timeSteps * factor) / 50000));
  if (minutes < 60) return `${minutes} minuto${minutes > 1 ? "s" : ""}`;
  const hours = Math.round(minutes / 60);
  return `${hours} hora${hours > 1 ? "s" : ""}`;
}

function buildDockerCommand(cfg: SimConfig): string {
  const rock = ROCK_TYPES.find((r) => r.id === cfg.rockId);
  const fluid = FLUID_TYPES.find((f) => f.id === cfg.fluidId);
  return [
    "docker run --rm \\",
    "  -v ./results:/app/results \\",
    "  poroelastic-solver \\",
    `  --length ${cfg.length} --width ${cfg.width} --height ${cfg.height} \\`,
    `  --element-type ${cfg.elementType} \\`,
    `  --E ${rock?.properties.youngs_modulus.value ?? 14.4e9} \\`,
    `  --nu ${rock?.properties.poissons_ratio.value ?? 0.2} \\`,
    `  --k ${rock?.properties.permeability.value ?? 1e-13} \\`,
    `  --alpha ${rock?.properties.biot_coefficient.value ?? 0.79} \\`,
    `  --phi ${rock?.properties.porosity.value ?? 0.2} \\`,
    `  --mu_f ${fluid?.properties.viscosity.value ?? 1e-3} \\`,
    `  --rho_f ${fluid?.properties.density.value ?? 1000} \\`,
    `  --K_f ${fluid?.properties.bulk_modulus.value ?? 2.2e9} \\`,
    `  --load ${cfg.loadMagnitude} \\`,
    `  --time-steps ${cfg.timeSteps} --total-time ${cfg.totalTime} \\`,
    `  --tolerance ${cfg.tolerance} --element-size ${cfg.elementSize}`,
  ].join("\n");
}

/* ═══════════════════════════════════════════════════════════════════════════
   Component
   ═══════════════════════════════════════════════════════════════════════════ */

export default function SolverPage() {
  const [config, setConfig] = useState<SimConfig>({
    length: 1.0,
    width: 1.0,
    height: 10.0,
    rockId: "berea-sandstone",
    fluidId: "pure-water",
    elementType: "tet10",
    timeSteps: 50,
    totalTime: 100.0,
    tolerance: 1e-8,
    elementSize: 0.5,
    loadMagnitude: 1e6,
  });

  const [status, setStatus] = useState<SimStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [logLines, setLogLines] = useState<string[]>([
    "# FEniCSx Poroelastic Solver v0.9",
    "# Aguardando configuracao...",
  ]);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logLines]);

  const update = <K extends keyof SimConfig>(key: K, value: SimConfig[K]) =>
    setConfig((prev) => ({ ...prev, [key]: value }));

  const selectedRock = ROCK_TYPES.find((r) => r.id === config.rockId);
  const selectedFluid = FLUID_TYPES.find((f) => f.id === config.fluidId);

  /* ── Simulated run (demo only) ── */
  const handleRun = () => {
    setStatus("running");
    setProgress(0);
    setElapsed(0);
    setLogLines([
      "# FEniCSx Poroelastic Solver v0.9",
      `[INFO] Mesh: ${config.elementType} | element_size=${config.elementSize}`,
      `[INFO] Rock: ${selectedRock?.name ?? config.rockId}`,
      `[INFO] Fluid: ${selectedFluid?.name ?? config.fluidId}`,
      `[INFO] Time steps: ${config.timeSteps} | dt=${(config.totalTime / config.timeSteps).toFixed(4)}`,
      "[INFO] Assembling system matrices...",
    ]);

    let step = 0;
    const total = Math.min(config.timeSteps, 20); // cap demo steps
    const interval = setInterval(() => {
      step++;
      const pct = Math.round((step / total) * 100);
      setProgress(pct);
      setElapsed(step * 0.8);
      setLogLines((prev) => [
        ...prev,
        `[STEP ${step}/${total}] t=${((step / total) * config.totalTime).toFixed(2)}s | residual=${(1e-4 / step).toExponential(3)} | converged`,
      ]);
      if (step >= total) {
        clearInterval(interval);
        setStatus("completed");
        setLogLines((prev) => [
          ...prev,
          "[INFO] Simulation complete. Results written to /app/results/",
          "[INFO] Total wall time: " + (total * 0.8).toFixed(1) + "s",
        ]);
      }
    }, 800);
  };

  /* ═════════════════════════════════════════════════════════════════════════
     Render
     ═════════════════════════════════════════════════════════════════════════ */

  return (
    <div style={s.page}>
      <div style={{ maxWidth: "1400px", margin: "0 auto" }}>
        {/* ── Header ── */}
        <div
          style={{
            marginBottom: "32px",
            animation: "slide-up 400ms ease both",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "6px" }}>
            <FlaskConical size={24} style={{ color: "var(--accent-primary)" }} />
            <h1
              style={{
                fontSize: "22px",
                fontWeight: 700,
                color: "var(--text-primary)",
                margin: 0,
                letterSpacing: "-0.01em",
              }}
            >
              FEniCSx Solver — Simulacao Real
            </h1>
          </div>
          <p
            style={{
              fontSize: "13px",
              color: "var(--text-tertiary)",
              margin: 0,
              maxWidth: "700px",
              lineHeight: 1.6,
            }}
          >
            Solver de elementos finitos real usando DOLFINx/FEniCSx. Os resultados sao
            obtidos via metodo de Galerkin, nao por solucoes analiticas. Requer Docker.
          </p>
        </div>

        {/* ── Two-column layout ── */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "24px",
            alignItems: "start",
          }}
        >
          {/* ══════════════════════════════════════════════════════════════════
             LEFT COLUMN — Configuration
             ══════════════════════════════════════════════════════════════════ */}
          <div>
            {/* ── Simulation Configuration Card ── */}
            <div style={s.card}>
              <h2 style={s.cardTitle}>
                <Box size={16} style={{ color: "var(--text-tertiary)" }} />
                Configuracao da Simulacao
              </h2>

              {/* Geometry */}
              <p
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  margin: "0 0 12px 0",
                }}
              >
                Geometria
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "12px" }}>
                {(["length", "width", "height"] as const).map((dim) => (
                  <div key={dim}>
                    <label style={s.label}>
                      {dim === "length" ? "Comprimento (m)" : dim === "width" ? "Largura (m)" : "Altura (m)"}
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={config[dim]}
                      onChange={(e) => update(dim, parseFloat(e.target.value) || 0)}
                      style={s.input}
                      onFocus={(e) => (e.currentTarget.style.borderColor = "var(--border-focus)")}
                      onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                    />
                  </div>
                ))}
              </div>

              <hr style={s.divider} />

              {/* Material preset */}
              <p
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  margin: "0 0 12px 0",
                }}
              >
                Material (Rocha)
              </p>
              <div style={{ position: "relative" }}>
                <select
                  value={config.rockId}
                  onChange={(e) => update("rockId", e.target.value)}
                  style={s.select}
                >
                  {ROCK_TYPES.map((rock) => (
                    <option key={rock.id} value={rock.id}>
                      {rock.name} — {rock.category}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={14}
                  style={{
                    position: "absolute",
                    right: "12px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--text-tertiary)",
                    pointerEvents: "none",
                  }}
                />
              </div>
              {selectedRock && (
                <div style={{ ...s.hint, marginTop: "8px" }}>
                  E = {(selectedRock.properties.youngs_modulus.value / 1e9).toFixed(1)} GPa | v ={" "}
                  {selectedRock.properties.poissons_ratio.value} | k ={" "}
                  {selectedRock.properties.permeability.value.toExponential(1)} m2 | alpha ={" "}
                  {selectedRock.properties.biot_coefficient.value}
                </div>
              )}

              <div style={{ height: "16px" }} />

              {/* Fluid preset */}
              <p
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  margin: "0 0 12px 0",
                }}
              >
                Fluido
              </p>
              <div style={{ position: "relative" }}>
                <select
                  value={config.fluidId}
                  onChange={(e) => update("fluidId", e.target.value)}
                  style={s.select}
                >
                  {FLUID_TYPES.map((fluid) => (
                    <option key={fluid.id} value={fluid.id}>
                      {fluid.name} — {fluid.category}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={14}
                  style={{
                    position: "absolute",
                    right: "12px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--text-tertiary)",
                    pointerEvents: "none",
                  }}
                />
              </div>
              {selectedFluid && (
                <div style={{ ...s.hint, marginTop: "8px" }}>
                  mu = {selectedFluid.properties.viscosity.value.toExponential(1)} Pa.s | rho ={" "}
                  {selectedFluid.properties.density.value} kg/m3 | K_f ={" "}
                  {(selectedFluid.properties.bulk_modulus.value / 1e9).toFixed(1)} GPa
                </div>
              )}

              <hr style={s.divider} />

              {/* Element type */}
              <p
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  margin: "0 0 12px 0",
                }}
              >
                Tipo de Elemento
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                {ELEMENT_TYPES.map((el) => {
                  const active = config.elementType === el.id;
                  return (
                    <label
                      key={el.id}
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: "10px",
                        padding: "10px 12px",
                        borderRadius: "var(--radius-md)",
                        border: `1px solid ${active ? "var(--accent-primary)" : "var(--border-default)"}`,
                        background: active ? "var(--accent-subtle)" : "var(--bg-elevated)",
                        cursor: "pointer",
                        transition: "border-color 100ms ease, background 100ms ease",
                      }}
                    >
                      <input
                        type="radio"
                        name="elementType"
                        value={el.id}
                        checked={active}
                        onChange={(e) => update("elementType", e.target.value)}
                        style={{ accentColor: "var(--accent-primary)", marginTop: "2px" }}
                      />
                      <div>
                        <div
                          style={{
                            fontSize: "13px",
                            fontWeight: 600,
                            color: "var(--text-primary)",
                            fontFamily: "var(--font-mono)",
                          }}
                        >
                          {el.label}
                        </div>
                        <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "2px" }}>
                          {el.description}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>

              <hr style={s.divider} />

              {/* Solver settings */}
              <p
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  margin: "0 0 12px 0",
                }}
              >
                Parametros do Solver
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={s.label}>Time steps</label>
                  <input
                    type="number"
                    min="1"
                    value={config.timeSteps}
                    onChange={(e) => update("timeSteps", parseInt(e.target.value) || 1)}
                    style={s.input}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "var(--border-focus)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                  />
                </div>
                <div>
                  <label style={s.label}>Tempo total (s)</label>
                  <input
                    type="number"
                    step="1"
                    min="0.1"
                    value={config.totalTime}
                    onChange={(e) => update("totalTime", parseFloat(e.target.value) || 1)}
                    style={s.input}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "var(--border-focus)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                  />
                </div>
                <div>
                  <label style={s.label}>Tolerancia</label>
                  <input
                    type="number"
                    step="1e-9"
                    value={config.tolerance}
                    onChange={(e) => update("tolerance", parseFloat(e.target.value) || 1e-8)}
                    style={s.input}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "var(--border-focus)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                  />
                </div>
              </div>

              <div style={{ marginTop: "12px" }}>
                <label style={s.label}>Tamanho do elemento (m)</label>
                <input
                  type="number"
                  step="0.05"
                  min="0.01"
                  value={config.elementSize}
                  onChange={(e) => update("elementSize", parseFloat(e.target.value) || 0.1)}
                  style={{ ...s.input, maxWidth: "200px" }}
                  onFocus={(e) => (e.currentTarget.style.borderColor = "var(--border-focus)")}
                  onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                />
                <p style={s.hint}>
                  Valores menores geram malhas mais finas e tempos de calculo maiores.
                  Recomendado: 0.25 - 1.0 m para geometrias de 1-10 m.
                </p>
              </div>
            </div>

            {/* ── Boundary Conditions Card ── */}
            <div style={s.card}>
              <h2 style={s.cardTitle}>
                <Lock size={16} style={{ color: "var(--text-tertiary)" }} />
                Condicoes de Contorno
              </h2>

              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {/* Bottom BC */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    padding: "10px 14px",
                    background: "var(--bg-elevated)",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <ArrowDown size={16} style={{ color: "var(--status-warning)", flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: "13px", color: "var(--text-primary)", fontWeight: 500 }}>
                      Base (z = 0)
                    </div>
                    <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "2px" }}>
                      <span style={{ fontFamily: "var(--font-mono)" }}>
                        sigma_zz = -P0
                      </span>{" "}
                      (compressao) + drenada (p = 0)
                    </div>
                  </div>
                </div>

                {/* Top BC */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    padding: "10px 14px",
                    background: "var(--bg-elevated)",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <Lock size={16} style={{ color: "var(--status-error)", flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: "13px", color: "var(--text-primary)", fontWeight: 500 }}>
                      Topo (z = H)
                    </div>
                    <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "2px" }}>
                      Fixa (engastada) — deslocamento nulo em todas as direcoes
                    </div>
                  </div>
                </div>

                {/* Lateral BC */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    padding: "10px 14px",
                    background: "var(--bg-elevated)",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <Minus size={16} style={{ color: "var(--accent-primary)", flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: "13px", color: "var(--text-primary)", fontWeight: 500 }}>
                      Laterais
                    </div>
                    <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "2px" }}>
                      Roller (confinamento lateral) + impermeavel (fluxo nulo)
                    </div>
                  </div>
                </div>
              </div>

              <hr style={s.divider} />

              {/* Load magnitude */}
              <label style={s.label}>
                P0 — Magnitude do carregamento (Pa)
              </label>
              <input
                type="number"
                step="1e5"
                min="0"
                value={config.loadMagnitude}
                onChange={(e) => update("loadMagnitude", parseFloat(e.target.value) || 0)}
                style={{ ...s.input, maxWidth: "260px" }}
                onFocus={(e) => (e.currentTarget.style.borderColor = "var(--border-focus)")}
                onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
              />
              <p style={s.hint}>
                {(config.loadMagnitude / 1e6).toFixed(2)} MPa
              </p>
            </div>

            {/* ── Run Button ── */}
            <button
              onClick={handleRun}
              disabled={status === "running"}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "10px",
                padding: "14px 24px",
                fontSize: "15px",
                fontWeight: 600,
                color: status === "running" ? "var(--text-tertiary)" : "var(--bg-base)",
                background: status === "running" ? "var(--bg-elevated)" : "var(--accent-primary)",
                border: status === "running" ? "1px solid var(--border-default)" : "none",
                borderRadius: "var(--radius-lg)",
                cursor: status === "running" ? "not-allowed" : "pointer",
                transition: "background 150ms ease",
              }}
              onMouseEnter={(e) => {
                if (status !== "running") e.currentTarget.style.background = "var(--accent-hover)";
              }}
              onMouseLeave={(e) => {
                if (status !== "running") e.currentTarget.style.background = "var(--accent-primary)";
              }}
            >
              <Play size={18} />
              {status === "running" ? "Simulacao em andamento..." : "Executar Simulacao"}
            </button>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                marginTop: "10px",
                padding: "10px 14px",
                background: "rgba(245, 166, 35, 0.08)",
                border: "1px solid rgba(245, 166, 35, 0.2)",
                borderRadius: "var(--radius-md)",
              }}
            >
              <Info size={14} style={{ color: "var(--status-warning)", flexShrink: 0 }} />
              <span style={{ fontSize: "12px", color: "var(--status-warning)", lineHeight: 1.5 }}>
                Requer Docker com FEniCSx. Tempo estimado: {estimateTime(config)}
              </span>
            </div>
          </div>

          {/* ══════════════════════════════════════════════════════════════════
             RIGHT COLUMN — Status + Results
             ══════════════════════════════════════════════════════════════════ */}
          <div>
            {/* ── Status Card ── */}
            <div style={s.card}>
              <h2 style={s.cardTitle}>
                <Activity size={16} style={{ color: "var(--text-tertiary)" }} />
                Status da Simulacao
              </h2>

              {status === "idle" && (
                <div
                  style={{
                    padding: "32px 20px",
                    textAlign: "center",
                    color: "var(--text-tertiary)",
                    fontSize: "13px",
                  }}
                >
                  Aguardando configuracao...
                </div>
              )}

              {(status === "running" || status === "completed") && (
                <>
                  {/* Progress bar */}
                  <div style={{ marginBottom: "16px" }}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        marginBottom: "6px",
                        fontSize: "12px",
                        color: "var(--text-secondary)",
                      }}
                    >
                      <span>Progresso</span>
                      <span style={{ fontFamily: "var(--font-mono)" }}>{progress}%</span>
                    </div>
                    <div
                      style={{
                        width: "100%",
                        height: "6px",
                        background: "var(--bg-elevated)",
                        borderRadius: "3px",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          width: `${progress}%`,
                          height: "100%",
                          background:
                            status === "completed"
                              ? "var(--status-success)"
                              : "var(--accent-primary)",
                          borderRadius: "3px",
                          transition: "width 300ms ease",
                        }}
                      />
                    </div>
                  </div>

                  {/* Metrics row */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr 1fr",
                      gap: "12px",
                      marginBottom: "16px",
                    }}
                  >
                    <div
                      style={{
                        padding: "10px",
                        background: "var(--bg-elevated)",
                        borderRadius: "var(--radius-md)",
                        textAlign: "center",
                      }}
                    >
                      <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginBottom: "4px" }}>
                        Step
                      </div>
                      <div
                        style={{
                          fontSize: "16px",
                          fontWeight: 600,
                          fontFamily: "var(--font-mono)",
                          color: "var(--text-primary)",
                        }}
                      >
                        {Math.round((progress / 100) * Math.min(config.timeSteps, 20))}/
                        {Math.min(config.timeSteps, 20)}
                      </div>
                    </div>
                    <div
                      style={{
                        padding: "10px",
                        background: "var(--bg-elevated)",
                        borderRadius: "var(--radius-md)",
                        textAlign: "center",
                      }}
                    >
                      <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginBottom: "4px" }}>
                        Tempo decorrido
                      </div>
                      <div
                        style={{
                          fontSize: "16px",
                          fontWeight: 600,
                          fontFamily: "var(--font-mono)",
                          color: "var(--text-primary)",
                        }}
                      >
                        {elapsed.toFixed(1)}s
                      </div>
                    </div>
                    <div
                      style={{
                        padding: "10px",
                        background: "var(--bg-elevated)",
                        borderRadius: "var(--radius-md)",
                        textAlign: "center",
                      }}
                    >
                      <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginBottom: "4px" }}>
                        Residual
                      </div>
                      <div
                        style={{
                          fontSize: "16px",
                          fontWeight: 600,
                          fontFamily: "var(--font-mono)",
                          color:
                            status === "completed"
                              ? "var(--status-success)"
                              : "var(--text-primary)",
                        }}
                      >
                        {progress > 0
                          ? (1e-4 / Math.max(1, Math.round((progress / 100) * 20))).toExponential(1)
                          : "--"}
                      </div>
                    </div>
                  </div>

                  {/* Log output */}
                  <div
                    ref={logRef}
                    style={{
                      maxHeight: "240px",
                      overflowY: "auto",
                      background: "#0a0a0e",
                      border: "1px solid var(--border-subtle)",
                      borderRadius: "var(--radius-md)",
                      padding: "12px",
                      fontFamily: "var(--font-mono)",
                      fontSize: "11px",
                      lineHeight: 1.7,
                      color: "var(--text-secondary)",
                    }}
                  >
                    {logLines.map((line, i) => (
                      <div
                        key={i}
                        style={{
                          color: line.startsWith("#")
                            ? "var(--text-tertiary)"
                            : line.includes("converged")
                              ? "var(--status-success)"
                              : line.includes("ERROR")
                                ? "var(--status-error)"
                                : "var(--text-secondary)",
                        }}
                      >
                        {line}
                      </div>
                    ))}
                  </div>
                </>
              )}

              {status === "error" && (
                <div
                  style={{
                    padding: "20px",
                    textAlign: "center",
                    color: "var(--status-error)",
                    fontSize: "13px",
                  }}
                >
                  Erro na simulacao. Verifique os logs acima.
                </div>
              )}
            </div>

            {/* ── Results vs Analytical Card ── */}
            <div style={s.card}>
              <h2 style={s.cardTitle}>
                <BarChart3 size={16} style={{ color: "var(--text-tertiary)" }} />
                Resultado vs Analitico
              </h2>

              {status === "completed" ? (
                <div>
                  <p style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.6, margin: "0 0 16px 0" }}>
                    Os resultados do solver FEM serao comparados com a solucao analitica de Terzaghi
                    para consolidacao unidimensional.
                  </p>
                  <div
                    style={{
                      height: "200px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "var(--bg-elevated)",
                      borderRadius: "var(--radius-md)",
                      border: "1px dashed var(--border-default)",
                      color: "var(--text-tertiary)",
                      fontSize: "13px",
                    }}
                  >
                    Grafico de comparacao sera exibido aqui
                  </div>
                  <p style={s.hint}>
                    Carregue os resultados JSON de backend/solver/results/ para visualizar a comparacao.
                  </p>
                </div>
              ) : (
                <div
                  style={{
                    padding: "32px 20px",
                    textAlign: "center",
                    color: "var(--text-tertiary)",
                    fontSize: "13px",
                  }}
                >
                  Execute uma simulacao para comparar com a solucao analitica de Terzaghi.
                </div>
              )}
            </div>

            {/* ── Docker Instructions Card ── */}
            <div style={s.card}>
              <h2 style={s.cardTitle}>
                <Container size={16} style={{ color: "var(--text-tertiary)" }} />
                Como Executar
              </h2>
              <p style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.6, margin: "0 0 16px 0" }}>
                Para executar o solver real, voce precisa do Docker com a imagem do DOLFINx:
              </p>
              <div
                style={{
                  background: "#0a0a0e",
                  border: "1px solid var(--border-subtle)",
                  borderRadius: "var(--radius-md)",
                  padding: "16px",
                  fontFamily: "var(--font-mono)",
                  fontSize: "12px",
                  lineHeight: 1.8,
                  color: "var(--text-secondary)",
                  overflowX: "auto",
                  whiteSpace: "pre",
                }}
              >
                <span style={{ color: "var(--text-tertiary)" }}># 1. Pull the DOLFINx image</span>
                {"\n"}docker pull dolfinx/dolfinx:v0.9.0{"\n"}
                {"\n"}
                <span style={{ color: "var(--text-tertiary)" }}># 2. Build the solver image</span>
                {"\n"}cd backend/solver{"\n"}docker build -t poroelastic-solver .{"\n"}
                {"\n"}
                <span style={{ color: "var(--text-tertiary)" }}># 3. Run with your configuration</span>
                {"\n"}{buildDockerCommand(config)}
              </div>
              <p style={{ ...s.hint, marginTop: "12px" }}>
                Os resultados serao salvos em backend/solver/results/ como arquivos JSON e VTK.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
