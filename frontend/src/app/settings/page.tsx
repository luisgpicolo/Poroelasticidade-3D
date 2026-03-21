"use client";

import { useState } from "react";
import { Settings, Globe, Eye, Info } from "lucide-react";

interface SettingsForm {
  apiUrl: string;
  wsUrl: string;
  defaultTimeSteps: number;
  defaultTolerance: string;
  defaultSolver: string;
  defaultColorMap: string;
  defaultField: string;
  wireframeDefault: boolean;
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<SettingsForm>({
    apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000",
    wsUrl: process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8000",
    defaultTimeSteps: 100,
    defaultTolerance: "1e-6",
    defaultSolver: "direct",
    defaultColorMap: "viridis",
    defaultField: "displacement",
    wireframeDefault: false,
  });

  const [saved, setSaved] = useState(false);

  const handleSave = () => {
    localStorage.setItem("poro3d-settings", JSON.stringify(settings));
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const update = <K extends keyof SettingsForm>(
    key: K,
    value: SettingsForm[K]
  ) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const inputClass =
    "w-full rounded-md px-3 py-2 text-sm font-mono focus:outline-none transition-colors" +
    " bg-[var(--bg-elevated)] border border-[var(--border-default)] text-[var(--text-primary)]" +
    " focus:border-[var(--accent-primary)]";

  const selectClass = inputClass;

  const labelClass = "mb-1.5 block text-[13px] text-[var(--text-secondary)]";

  const cardClass =
    "rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 space-y-6";

  const sectionTitleClass =
    "flex items-center gap-2 text-[16px] font-semibold text-[var(--text-primary)]";

  return (
    <div
      className="min-h-screen p-8"
      style={{ background: "var(--bg-base)" }}
    >
      <div className="mx-auto max-w-2xl space-y-6">
        {/* Header */}
        <h1 className="text-[20px] font-semibold text-[var(--text-primary)]">
          Settings
        </h1>

        {/* Connection Settings */}
        <section className={cardClass}>
          <h2 className={sectionTitleClass}>
            <Globe className="h-4 w-4 text-[var(--text-secondary)]" />
            Connection Settings
          </h2>
          <div>
            <label className={labelClass}>API URL</label>
            <input
              type="url"
              value={settings.apiUrl}
              onChange={(e) => update("apiUrl", e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>WebSocket URL</label>
            <input
              type="url"
              value={settings.wsUrl}
              onChange={(e) => update("wsUrl", e.target.value)}
              className={inputClass}
            />
          </div>
        </section>

        {/* Solver Defaults */}
        <section className={cardClass}>
          <h2 className={sectionTitleClass}>
            <Settings className="h-4 w-4 text-[var(--text-secondary)]" />
            Solver Defaults
          </h2>
          <div>
            <label className={labelClass}>Default Time Steps</label>
            <input
              type="number"
              min={1}
              value={settings.defaultTimeSteps}
              onChange={(e) =>
                update("defaultTimeSteps", parseInt(e.target.value, 10) || 1)
              }
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Default Tolerance</label>
            <input
              type="text"
              value={settings.defaultTolerance}
              onChange={(e) => update("defaultTolerance", e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Default Solver Type</label>
            <select
              value={settings.defaultSolver}
              onChange={(e) => update("defaultSolver", e.target.value)}
              className={selectClass}
            >
              <option value="direct">Direct (LU)</option>
              <option value="iterative">Iterative (CG)</option>
              <option value="multigrid">Multigrid</option>
            </select>
          </div>
        </section>

        {/* Visualization */}
        <section className={cardClass}>
          <h2 className={sectionTitleClass}>
            <Eye className="h-4 w-4 text-[var(--text-secondary)]" />
            Visualization
          </h2>
          <div>
            <label className={labelClass}>Default Color Map</label>
            <select
              value={settings.defaultColorMap}
              onChange={(e) => update("defaultColorMap", e.target.value)}
              className={selectClass}
            >
              <option value="viridis">Viridis</option>
              <option value="plasma">Plasma</option>
              <option value="coolwarm">Coolwarm</option>
              <option value="turbo">Turbo</option>
            </select>
          </div>
          <div>
            <label className={labelClass}>Default Field</label>
            <input
              type="text"
              value={settings.defaultField}
              onChange={(e) => update("defaultField", e.target.value)}
              className={inputClass}
            />
          </div>
          <div className="flex items-center justify-between">
            <label className="text-[13px] text-[var(--text-secondary)]">
              Wireframe Default
            </label>
            <button
              type="button"
              role="switch"
              aria-checked={settings.wireframeDefault}
              onClick={() =>
                update("wireframeDefault", !settings.wireframeDefault)
              }
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                settings.wireframeDefault
                  ? "bg-[var(--accent-primary)]"
                  : "bg-[var(--border-default)]"
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                  settings.wireframeDefault ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>
        </section>

        {/* About */}
        <section className={cardClass}>
          <h2 className={sectionTitleClass}>
            <Info className="h-4 w-4 text-[var(--text-secondary)]" />
            About
          </h2>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[13px] text-[var(--text-secondary)]">
                Version
              </span>
              <span className="text-sm font-mono text-[var(--text-primary)]">
                0.1.0
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[13px] text-[var(--text-secondary)]">
                Build
              </span>
              <span className="text-sm font-mono text-[var(--text-primary)]">
                2026.03.21-dev
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[13px] text-[var(--text-secondary)]">
                Documentation
              </span>
              <a
                href="https://github.com/luisg/Poroelasticidade-3D"
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-[var(--accent-primary)] hover:underline"
              >
                View Docs
              </a>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[13px] text-[var(--text-secondary)]">
                Source Code
              </span>
              <a
                href="https://github.com/luisg/Poroelasticidade-3D"
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-[var(--accent-primary)] hover:underline"
              >
                GitHub Repository
              </a>
            </div>
          </div>
        </section>

        {/* Save Button */}
        <div className="flex items-center justify-end gap-3 pt-2">
          {saved && (
            <span className="text-sm text-green-400">Settings saved.</span>
          )}
          <button
            onClick={handleSave}
            className="rounded-lg px-5 py-2.5 text-sm font-semibold transition-colors bg-[var(--accent-primary)] text-[var(--bg-base)] hover:opacity-90"
          >
            Save Changes
          </button>
        </div>
      </div>
    </div>
  );
}
