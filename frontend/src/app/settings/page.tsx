"use client";

import { useState } from "react";
import { Globe, Cpu, Eye, Info, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStageIntent } from "@/hooks/use-stage-intent";
import { cn } from "@/lib/utils";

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

/* ── Shared field classes (tokens via Tailwind + :focus-visible, sem JS) ── */

const fieldClass = cn(
  "w-full rounded-md border border-default bg-elevated px-3 py-2",
  "font-mono text-[13px] text-primary outline-none",
  "transition-[border-color,box-shadow] duration-[var(--transition-fast)]",
  "focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--accent-glow)]",
);
const selectFieldClass = cn(fieldClass, "cursor-pointer appearance-none pr-9");
const labelClass = "mb-1.5 block text-[12px] text-secondary";
const sectionTitleClass = "m-0 flex items-center gap-2 text-[15px] font-semibold text-primary";
const sectionIconClass = "h-4 w-4 shrink-0 text-tertiary";

/* ── Component ── */

export default function SettingsPage() {
  useStageIntent({ specimen: "none", hud: "none", surface: "glass-full" });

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
    <div className="mx-auto flex max-w-[640px] flex-col pb-8">
      {/* Header */}
      <h1 className="hud m-0 text-[20px] font-semibold leading-tight text-primary">Configurações</h1>

      {/* ── Connection ── */}
      <section className="mt-6 rounded-lg border border-subtle bg-surface p-6">
        <h2 className={sectionTitleClass}>
          <Globe className={sectionIconClass} />
          Conexão
        </h2>
        <hr className="my-5 border-t border-subtle" />

        <div>
          <label htmlFor="apiUrl" className={labelClass}>URL da API</label>
          <input
            id="apiUrl"
            type="url"
            value={settings.apiUrl}
            onChange={(e) => update("apiUrl", e.target.value)}
            className={fieldClass}
          />
        </div>

        <div className="mt-4">
          <label htmlFor="wsUrl" className={labelClass}>URL do WebSocket</label>
          <input
            id="wsUrl"
            type="url"
            value={settings.wsUrl}
            onChange={(e) => update("wsUrl", e.target.value)}
            className={fieldClass}
          />
        </div>
      </section>

      {/* ── Solver Defaults ── */}
      <section className="mt-4 rounded-lg border border-subtle bg-surface p-6">
        <h2 className={sectionTitleClass}>
          <Cpu className={sectionIconClass} />
          Padrões do Solver
        </h2>
        <hr className="my-5 border-t border-subtle" />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="defaultTimeSteps" className={labelClass}>Passos de Tempo</label>
            <input
              id="defaultTimeSteps"
              type="number"
              min={1}
              value={settings.defaultTimeSteps}
              onChange={(e) => update("defaultTimeSteps", parseInt(e.target.value, 10) || 1)}
              className={cn(fieldClass, "tabular-nums")}
            />
          </div>
          <div>
            <label htmlFor="defaultTolerance" className={labelClass}>Tolerância</label>
            <input
              id="defaultTolerance"
              type="text"
              value={settings.defaultTolerance}
              onChange={(e) => update("defaultTolerance", e.target.value)}
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="defaultSolver" className={labelClass}>Tipo de Solver</label>
            <div className="relative">
              <select
                id="defaultSolver"
                value={settings.defaultSolver}
                onChange={(e) => update("defaultSolver", e.target.value)}
                className={selectFieldClass}
              >
                <option value="direct">Direto (LU)</option>
                <option value="iterative">Iterativo (CG)</option>
                <option value="multigrid">Multigrade</option>
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary"
                aria-hidden="true"
              />
            </div>
          </div>
          <div>
            <label htmlFor="meshElements" className={labelClass}>Elementos da Malha</label>
            <input
              id="meshElements"
              type="number"
              min={1}
              value={settings.meshElements}
              onChange={(e) => update("meshElements", parseInt(e.target.value, 10) || 1000)}
              className={cn(fieldClass, "tabular-nums")}
            />
          </div>
        </div>
      </section>

      {/* ── Visualization ── */}
      <section className="mt-4 rounded-lg border border-subtle bg-surface p-6">
        <h2 className={sectionTitleClass}>
          <Eye className={sectionIconClass} />
          Visualização
        </h2>
        <hr className="my-5 border-t border-subtle" />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="defaultColorMap" className={labelClass}>Mapa de Cores</label>
            <div className="relative">
              <select
                id="defaultColorMap"
                value={settings.defaultColorMap}
                onChange={(e) => update("defaultColorMap", e.target.value)}
                className={selectFieldClass}
              >
                <option value="viridis">Viridis</option>
                <option value="plasma">Plasma</option>
                <option value="coolwarm">Coolwarm</option>
                <option value="turbo">Turbo</option>
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary"
                aria-hidden="true"
              />
            </div>
          </div>
          <div>
            <label htmlFor="defaultField" className={labelClass}>Campo Padrão</label>
            <input
              id="defaultField"
              type="text"
              value={settings.defaultField}
              onChange={(e) => update("defaultField", e.target.value)}
              className={fieldClass}
            />
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between">
          <span id="wireframe-label" className="text-[12px] text-secondary">
            Wireframe
          </span>
          <label className="relative inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center">
            <input
              type="checkbox"
              role="switch"
              aria-labelledby="wireframe-label"
              checked={settings.wireframeDefault}
              onChange={(e) => update("wireframeDefault", e.target.checked)}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute h-5 w-9 rounded-full border transition-colors duration-150",
                "border-default bg-elevated",
                "peer-checked:border-accent peer-checked:bg-accent",
                "peer-focus-visible:shadow-[0_0_0_3px_var(--accent-glow)]",
              )}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-[2px] h-3.5 w-3.5 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.3)] transition-transform duration-150 peer-checked:translate-x-[15px]"
            />
          </label>
        </div>
      </section>

      {/* ── About ── */}
      <section className="mt-4 rounded-lg border border-subtle bg-surface p-6">
        <h2 className={sectionTitleClass}>
          <Info className={sectionIconClass} />
          Sobre
        </h2>
        <hr className="my-5 border-t border-subtle" />

        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between py-1">
            <span className="text-[12px] text-secondary">Versão</span>
            <span className="font-mono text-[13px] text-primary">0.1.0</span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[12px] text-secondary">Build</span>
            <span className="font-mono text-[13px] text-primary">2026.03.21-dev</span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[12px] text-secondary">Documentação</span>
            <a
              href="https://github.com/luisg/Poroelasticidade-3D"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[13px] text-accent no-underline transition-colors hover:text-accent-hover focus-visible:underline"
            >
              Ver documentação
            </a>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[12px] text-secondary">Código-fonte</span>
            <a
              href="https://github.com/luisg/Poroelasticidade-3D"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[13px] text-accent no-underline transition-colors hover:text-accent-hover focus-visible:underline"
            >
              Repositório no GitHub
            </a>
          </div>
        </div>
      </section>

      {/* ── Save ── */}
      <div className="mt-6 flex items-center justify-end gap-3">
        {saved && <span className="text-[13px] text-success">Configurações salvas.</span>}
        <Button onClick={handleSave}>Salvar Alterações</Button>
      </div>
    </div>
  );
}
