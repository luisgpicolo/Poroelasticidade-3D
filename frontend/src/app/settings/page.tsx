"use client";

import { useState } from "react";
import { Globe, Cpu, Eye, Info } from "lucide-react";

/* ── Types ── */

interface SettingsForm {
  apiUrl: string;
  wsUrl: string;
  defaultTimeSteps: number;
  defaultTolerance: string;
  defaultSolver: string;
  meshElements: number;
  defaultColorMap: string;
  defaultField: string;
  wireframeDefault: boolean;
}

/* ── Inline style helpers (CSS vars only) ── */

const styles = {
  page: {
    minHeight: "100%",
    padding: "32px",
    background: "var(--bg-base)",
    overflowY: "auto" as const,
  },
  header: {
    fontSize: "20px",
    fontWeight: 600,
    color: "var(--text-primary)",
    margin: 0,
    lineHeight: 1.3,
  },
  card: {
    background: "var(--bg-surface)",
    border: "1px solid var(--border-subtle)",
    borderRadius: "var(--radius-lg)",
    padding: "24px",
  },
  sectionTitle: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    fontSize: "15px",
    fontWeight: 600,
    color: "var(--text-primary)",
    margin: 0,
    lineHeight: 1.4,
  },
  sectionIcon: {
    width: "16px",
    height: "16px",
    color: "var(--text-tertiary)",
    flexShrink: 0,
  } as React.CSSProperties,
  divider: {
    border: "none",
    borderTop: "1px solid var(--border-subtle)",
    margin: "20px 0",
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
    transition: "border-color var(--transition-fast), box-shadow var(--transition-fast)",
  },
  select: {
    width: "100%",
    padding: "8px 12px",
    fontSize: "13px",
    fontFamily: "var(--font-mono)",
    color: "var(--text-primary)",
    background: "var(--bg-elevated)",
    border: "1px solid var(--border-default)",
    borderRadius: "var(--radius-md)",
    outline: "none",
    cursor: "pointer",
    transition: "border-color var(--transition-fast), box-shadow var(--transition-fast)",
    appearance: "none" as const,
    backgroundImage:
      'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'12\' height=\'12\' viewBox=\'0 0 12 12\' fill=\'none\'%3E%3Cpath d=\'M3 4.5L6 7.5L9 4.5\' stroke=\'%235c5c6e\' stroke-width=\'1.5\' stroke-linecap=\'round\' stroke-linejoin=\'round\'/%3E%3C/svg%3E")',
    backgroundRepeat: "no-repeat",
    backgroundPosition: "right 12px center",
    paddingRight: "36px",
  },
  saveBtn: {
    padding: "8px 20px",
    fontSize: "13px",
    fontWeight: 600,
    color: "#000000",
    background: "var(--accent-primary)",
    border: "none",
    borderRadius: "var(--radius-md)",
    cursor: "pointer",
    transition: "background var(--transition-fast), opacity var(--transition-fast)",
    lineHeight: 1.4,
  },
  savedMsg: {
    fontSize: "13px",
    color: "var(--status-success)",
    lineHeight: 1.4,
  },
  aboutRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "4px 0",
  },
  aboutLabel: {
    fontSize: "12px",
    color: "var(--text-secondary)",
  },
  aboutValue: {
    fontSize: "13px",
    fontFamily: "var(--font-mono)",
    color: "var(--text-primary)",
  },
  aboutLink: {
    fontSize: "13px",
    color: "var(--accent-primary)",
    textDecoration: "none",
    transition: "color var(--transition-fast)",
  },
  /* Toggle switch */
  switchTrack: (on: boolean): React.CSSProperties => ({
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    width: "36px",
    height: "20px",
    borderRadius: "10px",
    background: on ? "var(--accent-primary)" : "var(--bg-elevated)",
    border: on ? "1px solid var(--accent-primary)" : "1px solid var(--border-default)",
    cursor: "pointer",
    transition: "background var(--transition-base), border-color var(--transition-base)",
    flexShrink: 0,
    padding: 0,
  }),
  switchThumb: (on: boolean): React.CSSProperties => ({
    position: "absolute",
    top: "2px",
    left: on ? "17px" : "2px",
    width: "14px",
    height: "14px",
    borderRadius: "50%",
    background: "#ffffff",
    boxShadow: "0 1px 3px rgba(0,0,0,0.3)",
    transition: "left var(--transition-base)",
    pointerEvents: "none",
  }),
} as const;

/* ── Focus handler ── */

function handleFocus(e: React.FocusEvent<HTMLInputElement | HTMLSelectElement>) {
  e.target.style.borderColor = "var(--border-focus)";
  e.target.style.boxShadow = "0 0 0 3px var(--accent-glow)";
}

function handleBlur(e: React.FocusEvent<HTMLInputElement | HTMLSelectElement>) {
  e.target.style.borderColor = "var(--border-default)";
  e.target.style.boxShadow = "none";
}

/* ── Component ── */

export default function SettingsPage() {
  const [settings, setSettings] = useState<SettingsForm>(() => {
    const defaults: SettingsForm = {
      apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000",
      wsUrl: process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8000",
      defaultTimeSteps: 100,
      defaultTolerance: "1e-6",
      defaultSolver: "direct",
      meshElements: 1000,
      defaultColorMap: "viridis",
      defaultField: "displacement",
      wireframeDefault: false,
    };
    if (typeof window !== "undefined") {
      try {
        const stored = localStorage.getItem("poro3d-settings");
        if (stored) return { ...defaults, ...JSON.parse(stored) };
      } catch {
        /* ignore */
      }
    }
    return defaults;
  });

  const [saved, setSaved] = useState(false);

  const handleSave = () => {
    localStorage.setItem("poro3d-settings", JSON.stringify(settings));
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const update = <K extends keyof SettingsForm>(key: K, value: SettingsForm[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div style={styles.page}>
      <div style={{ maxWidth: "640px", margin: "0 auto" }}>
        {/* Header */}
        <h1 style={styles.header}>Configurações</h1>

        {/* ── Connection ── */}
        <section style={{ ...styles.card, marginTop: "24px" }}>
          <h2 style={styles.sectionTitle}>
            <Globe style={styles.sectionIcon} />
            Conexão
          </h2>
          <hr style={styles.divider} />

          <div>
            <label style={styles.label}>URL da API</label>
            <input
              type="url"
              value={settings.apiUrl}
              onChange={(e) => update("apiUrl", e.target.value)}
              onFocus={handleFocus}
              onBlur={handleBlur}
              style={styles.input}
            />
          </div>

          <div style={{ marginTop: "16px" }}>
            <label style={styles.label}>URL do WebSocket</label>
            <input
              type="url"
              value={settings.wsUrl}
              onChange={(e) => update("wsUrl", e.target.value)}
              onFocus={handleFocus}
              onBlur={handleBlur}
              style={styles.input}
            />
          </div>
        </section>

        {/* ── Solver Defaults ── */}
        <section style={{ ...styles.card, marginTop: "16px" }}>
          <h2 style={styles.sectionTitle}>
            <Cpu style={styles.sectionIcon} />
            Padrões do Solver
          </h2>
          <hr style={styles.divider} />

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" }}>
            <div>
              <label style={styles.label}>Passos de Tempo</label>
              <input
                type="number"
                min={1}
                value={settings.defaultTimeSteps}
                onChange={(e) => update("defaultTimeSteps", parseInt(e.target.value, 10) || 1)}
                onFocus={handleFocus}
                onBlur={handleBlur}
                style={styles.input}
              />
            </div>
            <div>
              <label style={styles.label}>Tolerância</label>
              <input
                type="text"
                value={settings.defaultTolerance}
                onChange={(e) => update("defaultTolerance", e.target.value)}
                onFocus={handleFocus}
                onBlur={handleBlur}
                style={styles.input}
              />
            </div>
            <div>
              <label style={styles.label}>Tipo de Solver</label>
              <select
                value={settings.defaultSolver}
                onChange={(e) => update("defaultSolver", e.target.value)}
                onFocus={handleFocus as any}
                onBlur={handleBlur as any}
                style={styles.select}
              >
                <option value="direct">Direto (LU)</option>
                <option value="iterative">Iterativo (CG)</option>
                <option value="multigrid">Multigrade</option>
              </select>
            </div>
            <div>
              <label style={styles.label}>Elementos da Malha</label>
              <input
                type="number"
                min={1}
                value={settings.meshElements}
                onChange={(e) => update("meshElements", parseInt(e.target.value, 10) || 1000)}
                onFocus={handleFocus}
                onBlur={handleBlur}
                style={styles.input}
              />
            </div>
          </div>
        </section>

        {/* ── Visualization ── */}
        <section style={{ ...styles.card, marginTop: "16px" }}>
          <h2 style={styles.sectionTitle}>
            <Eye style={styles.sectionIcon} />
            Visualização
          </h2>
          <hr style={styles.divider} />

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" }}>
            <div>
              <label style={styles.label}>Mapa de Cores</label>
              <select
                value={settings.defaultColorMap}
                onChange={(e) => update("defaultColorMap", e.target.value)}
                onFocus={handleFocus as any}
                onBlur={handleBlur as any}
                style={styles.select}
              >
                <option value="viridis">Viridis</option>
                <option value="plasma">Plasma</option>
                <option value="coolwarm">Coolwarm</option>
                <option value="turbo">Turbo</option>
              </select>
            </div>
            <div>
              <label style={styles.label}>Campo Padrão</label>
              <input
                type="text"
                value={settings.defaultField}
                onChange={(e) => update("defaultField", e.target.value)}
                onFocus={handleFocus}
                onBlur={handleBlur}
                style={styles.input}
              />
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginTop: "20px",
            }}
          >
            <label style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
              Wireframe
            </label>
            <button
              type="button"
              role="switch"
              aria-checked={settings.wireframeDefault}
              onClick={() => update("wireframeDefault", !settings.wireframeDefault)}
              style={styles.switchTrack(settings.wireframeDefault)}
            >
              <span style={styles.switchThumb(settings.wireframeDefault)} />
            </button>
          </div>
        </section>

        {/* ── About ── */}
        <section style={{ ...styles.card, marginTop: "16px" }}>
          <h2 style={styles.sectionTitle}>
            <Info style={styles.sectionIcon} />
            Sobre
          </h2>
          <hr style={styles.divider} />

          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={styles.aboutRow}>
              <span style={styles.aboutLabel}>Versão</span>
              <span style={styles.aboutValue}>0.1.0</span>
            </div>
            <div style={styles.aboutRow}>
              <span style={styles.aboutLabel}>Build</span>
              <span style={styles.aboutValue}>2026.03.21-dev</span>
            </div>
            <div style={styles.aboutRow}>
              <span style={styles.aboutLabel}>Documentação</span>
              <a
                href="https://github.com/luisg/Poroelasticidade-3D"
                target="_blank"
                rel="noopener noreferrer"
                style={styles.aboutLink}
              >
                Ver documentação
              </a>
            </div>
            <div style={styles.aboutRow}>
              <span style={styles.aboutLabel}>Código-fonte</span>
              <a
                href="https://github.com/luisg/Poroelasticidade-3D"
                target="_blank"
                rel="noopener noreferrer"
                style={styles.aboutLink}
              >
                Repositório no GitHub
              </a>
            </div>
          </div>
        </section>

        {/* ── Save ── */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: "12px",
            marginTop: "24px",
            paddingBottom: "32px",
          }}
        >
          {saved && <span style={styles.savedMsg}>Configurações salvas.</span>}
          <button
            onClick={handleSave}
            onMouseEnter={(e) => {
              (e.target as HTMLButtonElement).style.background = "var(--accent-hover)";
            }}
            onMouseLeave={(e) => {
              (e.target as HTMLButtonElement).style.background = "var(--accent-primary)";
            }}
            style={styles.saveBtn}
          >
            Salvar Alterações
          </button>
        </div>
      </div>
    </div>
  );
}
