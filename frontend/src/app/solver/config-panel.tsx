"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Box, ChevronDown, Info } from "lucide-react";
import { MicroLabel } from "@/components/ui/hud";
import { ReservoirGallery } from "@/components/ui/reservoir-gallery";
import { ROCK_TYPES } from "@/lib/rocks-database";
import { FLUID_TYPES } from "@/lib/fluids-database";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import { ELEMENT_TYPES, type SimConfig } from "@/types/solver";
import { useDeploymentMode } from "@/components/deployment-mode";
import { isElementSupported, isFemMode } from "./element-support";
import { cn } from "@/lib/utils";
import {
  formatSimulationNumber,
  parseSimulationNumber,
  SIMULATION_LIMITS,
  suggestElementSizeForBudget,
  validateSimConfig,
} from "@/lib/simulation-validation";

/* ── Átomos de formulário do modo solver ───────────────────────────────────
 * Ficam aqui porque o painel de configuração é quem os usa em quantidade; o
 * painel de contorno importa os mesmos átomos para não divergir.
 * ────────────────────────────────────────────────────────────────────────── */

/** Bloco de painel: hairline sobre o vidro do modo, sem caixa opaca. */
export function Panel({
  title,
  icon,
  children,
  className,
}: {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-lg border border-subtle p-5",
        className,
      )}
    >
      <h2 className="mb-5 flex items-center gap-2 text-[length:var(--text-md)] leading-tight font-semibold text-primary">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Rótulo de seção dentro de um painel. */
export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <MicroLabel className="mb-3 block text-secondary">{children}</MicroLabel>
  );
}

/** Nota auxiliar sob um campo — texto terciário, nunca dado inventado. */
export function Hint({ children }: { children: ReactNode }) {
  return (
    <p className="mt-1 text-[length:var(--text-xs)] leading-normal text-tertiary">
      {children}
    </p>
  );
}

/**
 * Módulo volumétrico com unidade adaptativa.
 *
 * `(v / 1e9).toFixed(1)` transformava os 40 MPa do CO2 supercrítico em
 * "0.0 GPa" — um zero com cara de medição para um valor que existe.
 */
export function formatModulus(pascals: number): string {
  if (!Number.isFinite(pascals)) return "—";
  const abs = Math.abs(pascals);
  if (abs >= 1e9) return `${(pascals / 1e9).toFixed(1)} GPa`;
  if (abs >= 1e6) return `${(pascals / 1e6).toFixed(abs >= 1e7 ? 0 : 1)} MPa`;
  if (abs >= 1e3) return `${(pascals / 1e3).toFixed(0)} kPa`;
  return `${pascals.toExponential(1)} Pa`;
}

const CONTROL_CLASS =
  "w-full rounded-md border border-default bg-elevated px-3 py-2 text-[length:var(--text-base)] text-primary outline-none transition-colors focus:border-focus";

/** Campo numérico: mono + tabular, foco em CSS (nunca onFocus de estilo). */
export function NumberField({
  label,
  value,
  onChange,
  step,
  min,
  max,
  error,
  className,
  children,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  step?: string;
  min?: string;
  max?: string;
  error?: string;
  className?: string;
  children?: ReactNode;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => formatSimulationNumber(value));
  const [parseError, setParseError] = useState<string | null>(null);
  const displayedValue = editing ? draft : formatSimulationNumber(value);

  useEffect(() => {
    if (!editing) setDraft(formatSimulationNumber(value));
  }, [editing, value]);

  const commit = () => {
    const parsed = parseSimulationNumber(draft);
    if (parsed === null) {
      setParseError("Enter a valid number.");
      return;
    }
    setParseError(null);
    onChange(parsed);
    setEditing(false);
  };
  const message = parseError ?? error;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-[length:var(--text-sm)] text-secondary">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        step={step}
        min={min}
        max={max}
        value={displayedValue}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? `${id}-error` : undefined}
        onFocus={() => {
          setEditing(true);
          setDraft(String(value));
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          const parsed = parseSimulationNumber(e.target.value);
          if (parsed !== null) {
            setParseError(null);
            onChange(parsed);
          } else {
            // Propagate an invalid edit immediately so a run cannot silently
            // reuse the prior value while the visible field says otherwise.
            onChange(Number.NaN);
          }
        }}
        onBlur={commit}
        className={cn(CONTROL_CLASS, "font-mono tabular-nums", message && "border-error focus:border-error")}
      />
      {message && <p id={`${id}-error`} className="mt-1 text-[length:var(--text-xs)] leading-normal text-error">{message}</p>}
      {children}
    </div>
  );
}

/** Select com chevron desenhado — `appearance-none` + ícone sem eventos. */
function SelectField({
  label,
  value,
  disabled,
  onChange,
  children,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="relative">
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          CONTROL_CLASS,
          "min-h-[38px] cursor-pointer appearance-none pr-9 disabled:cursor-not-allowed disabled:opacity-50",
        )}
      >
        {children}
      </select>
      <ChevronDown
        size={14}
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-tertiary"
      />
    </div>
  );
}

/** Chave → rótulo → leitura → patch. Evita chave computada genérica (que o TS
 *  alargaria para índice de string e deixaria de casar com `Partial<SimConfig>`). */
const DIMENSIONS: ReadonlyArray<{
  label: string;
  error: (errors: ReturnType<typeof validateSimConfig>) => string | undefined;
  read: (c: SimConfig) => number;
  patch: (v: number) => Partial<SimConfig>;
}> = [
  { label: "Length (m)", error: (errors) => errors.length, read: (c) => c.length, patch: (v) => ({ length: v }) },
  { label: "Width (m)", error: (errors) => errors.width, read: (c) => c.width, patch: (v) => ({ width: v }) },
  { label: "Height (m)", error: (errors) => errors.height, read: (c) => c.height, patch: (v) => ({ height: v }) },
];

/** Valor da opção sintética exibida quando o preset manda no material. */
const RESERVOIR_DEFINED = "__reservoir_defined";

/* ═══════════════════════════════════════════════════════════════════════════
   Painel de configuração
   ═══════════════════════════════════════════════════════════════════════════ */

export function ConfigPanel({
  config,
  onChange,
}: {
  config: SimConfig;
  onChange: (patch: Partial<SimConfig>) => void;
}) {
  const selectedRock = ROCK_TYPES.find((r) => r.id === config.rockId);
  const selectedFluid = FLUID_TYPES.find((f) => f.id === config.fluidId);
  const selectedReservoir = config.reservoirId
    ? RESERVOIR_EXAMPLES.find((r) => r.id === config.reservoirId)
    : undefined;
  const errors = validateSimConfig(config);
  const { mode: deploymentMode } = useDeploymentMode();
  const femMode = isFemMode(deploymentMode);

  return (
    <Panel title="Simulation Configuration" icon={<Box size={16} className="text-tertiary" />}>
      <SectionLabel>Geometry</SectionLabel>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {DIMENSIONS.map((dim) => (
          <NumberField
            key={dim.label}
            label={dim.label}
            value={dim.read(config)}
            step="0.1"
            min="0.1"
            max={String(SIMULATION_LIMITS.dimension.max)}
            error={dim.error(errors)}
            onChange={(v) => onChange(dim.patch(v))}
          />
        ))}
      </div>

      <hr className="my-5 border-t border-subtle" />

      <SectionLabel>Material (rock)</SectionLabel>
      {/* Com um reservatório real selecionado, o material vem dele. O select
          desabilitado continuava exibindo "Berea Sandstone" — o valor que
          NÃO está em vigor. Uma opção sintética diz o que manda de verdade. */}
      <SelectField
        label="Rock material"
        value={selectedReservoir ? RESERVOIR_DEFINED : config.rockId}
        disabled={!!selectedReservoir}
        onChange={(v) => onChange({ rockId: v })}
      >
        {selectedReservoir ? (
          <option value={RESERVOIR_DEFINED}>
            Defined by the reservoir — {selectedReservoir.name}
          </option>
        ) : (
          ROCK_TYPES.map((rock) => (
            <option key={rock.id} value={rock.id}>
              {rock.name} — {rock.category}
            </option>
          ))
        )}
      </SelectField>
      {selectedReservoir ? (
        <Hint>
          Defined by the reservoir: E ={" "}
          {(selectedReservoir.material.young_modulus / 1e9).toFixed(1)} GPa | ν ={" "}
          {selectedReservoir.material.poisson_ratio} | k ={" "}
          {selectedReservoir.material.permeability.toExponential(1)} m² | α ={" "}
          {selectedReservoir.material.biot_coefficient} | φ ={" "}
          {selectedReservoir.material.porosity}
        </Hint>
      ) : selectedRock ? (
        <Hint>
          E = {(selectedRock.properties.youngs_modulus.value / 1e9).toFixed(1)} GPa | ν ={" "}
          {selectedRock.properties.poissons_ratio.value} | k ={" "}
          {selectedRock.properties.permeability.value.toExponential(1)} m² | α ={" "}
          {selectedRock.properties.biot_coefficient.value}
        </Hint>
      ) : null}

      <div className="h-4" />

      <SectionLabel>Fluid</SectionLabel>
      <SelectField
        label="Fluid"
        value={selectedReservoir ? RESERVOIR_DEFINED : config.fluidId}
        disabled={!!selectedReservoir}
        onChange={(v) => onChange({ fluidId: v })}
      >
        {selectedReservoir ? (
          <option value={RESERVOIR_DEFINED}>
            Defined by the reservoir — {selectedReservoir.fluidType}
          </option>
        ) : (
          FLUID_TYPES.map((fluid) => (
            <option key={fluid.id} value={fluid.id}>
              {fluid.name} — {fluid.category}
            </option>
          ))
        )}
      </SelectField>
      {selectedReservoir ? (
        <Hint>
          Fluid: {selectedReservoir.fluidType} | μ ={" "}
          {selectedReservoir.material.fluid_viscosity.toExponential(1)} Pa·s
        </Hint>
      ) : selectedFluid ? (
        <Hint>
          μ = {selectedFluid.properties.viscosity.value.toExponential(1)} Pa·s | ρ ={" "}
          {selectedFluid.properties.density.value} kg/m³ | K_f ={" "}
          {formatModulus(selectedFluid.properties.bulk_modulus.value)}
        </Hint>
      ) : null}

      <hr className="my-5 border-t border-subtle" />

      <NumberField label="Fluid bulk modulus (Pa)"
        value={config.fluidBulkModulus ?? (selectedReservoir ? 2.2e9 : selectedFluid?.properties.bulk_modulus.value ?? 2.2e9)}
        step="1000000" min="100000" max="1000000000000" error={errors.fluidBulkModulus} onChange={v=>onChange({fluidBulkModulus:v})}>
        <Hint>{selectedReservoir ? "Required modelling assumption: the default 2.2 GPa is water-like, not a measured value for this field. Enter the appropriate fluid modulus, especially for gas." : "Used in Biot storage and initial pore pressure. Values refer to the selected fluid's reference conditions."} Grain modulus is assumed to be 36 GPa.</Hint>
      </NumberField>
      <hr className="my-5 border-t border-subtle" />
      <SectionLabel>Element type</SectionLabel>
      <Hint>
        {femMode
          ? "The FEM service solves Biot with a mixed quadratic-displacement / linear-pressure pair, so only Tet10 and Hex27 run there. Tet4 and Hex8 are available in Hosted analytical mode, where the element selects display connectivity only."
          : "In analytical mode, this selects display connectivity only; all four use the same 1D equations. The FEM service supports Tet10/P1 and Hex27/Q1 mixed pairs on block geometry."}
      </Hint>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {ELEMENT_TYPES.map((el) => {
          const active = config.elementType === el.id;
          // Elemento que o serviço FEM recusa fica visível e desabilitado, com
          // o motivo: escondê-lo faria a lista mudar sozinha ao trocar de modo.
          const unavailable = !isElementSupported(deploymentMode, el.id);
          return (
            <label
              key={el.id}
              className={cn(
                "flex min-h-[44px] items-start gap-2.5 rounded-md border p-3 transition-colors",
                unavailable
                  ? "cursor-not-allowed border-subtle bg-elevated opacity-60"
                  : "cursor-pointer hover:border-strong focus-within:border-accent",
                active
                  ? "border-accent bg-accent-subtle shadow-glow"
                  : !unavailable && "border-default bg-elevated",
              )}
            >
              <input
                type="radio"
                name="elementType"
                value={el.id}
                checked={active}
                disabled={unavailable}
                onChange={(e) => onChange({ elementType: e.target.value })}
                className="mt-0.5 accent-[var(--accent-primary)] disabled:cursor-not-allowed"
              />
              <span className="block">
                <span className="block font-mono text-[length:var(--text-base)] font-semibold text-primary">
                  {el.label}
                </span>
                <span className="mt-0.5 block text-[length:var(--text-xs)] text-tertiary">
                  {unavailable
                    ? "Not available with the FEM service — switch Compute mode to Hosted analytical to use it."
                    : el.description}
                </span>
              </span>
            </label>
          );
        })}
      </div>

      <hr className="my-5 border-t border-subtle" />

      <SectionLabel>Solver Parameters</SectionLabel>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <NumberField
          label="Time steps"
          value={config.timeSteps}
          min="1"
          max="500"
          error={errors.timeSteps}
          onChange={(v) => onChange({ timeSteps: v })}
        />
        <NumberField
          label="Total time (s)"
          value={config.totalTime}
          step="1"
          min="0.1"
          max="31536000"
          error={errors.totalTime}
          onChange={(v) => onChange({ totalTime: v })}
        />
        <NumberField
          label="Tolerance"
          value={config.tolerance}
          step="1e-9"
          min="0.000000000001"
          max="0.001"
          error={errors.tolerance}
          onChange={(v) => onChange({ tolerance: v })}
        />
      </div>

      <div className="mt-3 max-w-[220px]">
        <NumberField
          label="Element size (m)"
          value={config.elementSize}
          step="0.05"
          min="0.01"
          max="1000000"
          error={errors.elementSize}
          onChange={(v) => onChange({ elementSize: v })}
        />
      </div>
      <Hint>
        Smaller values generate finer meshes and longer computation times. The interactive 3D FEM
        service is limited to {SIMULATION_LIMITS.maxFemCells.toLocaleString("en-US")} structured cells;
        this is an application resource budget, not a reservoir-property limit.
      </Hint>

      <div className="mt-5 flex items-center gap-2 rounded-md border border-[color-mix(in_srgb,var(--status-warning)_22%,transparent)] bg-accent-warm-subtle px-3.5 py-2.5">
        <Info size={14} aria-hidden="true" className="shrink-0 text-warning" />
        <span className="text-[length:var(--text-sm)] leading-normal text-warning">
          Estimated 3D FEM workload:{" "}
          {estimateTime(config)}
        </span>
      </div>
    </Panel>
  );
}

/**
 * Estimativa grosseira de duração a partir da malha e do número de passos.
 *
 * FE-C-14: com "abc" no campo Length o `NumberField` propaga NaN de propósito
 * (é o que impede a execução de reusar em silêncio o valor antigo), e o banner
 * afirmava "Estimated 3D FEM workload: NaN hours" — uma estimativa que ninguém
 * calculou, escrita como se tivesse sido. Entrada inválida não tem estimativa:
 * o banner mostra um travessão até a geometria voltar a ser um número.
 */
export const NO_WORKLOAD_ESTIMATE = "—";

export function estimateTime(cfg: SimConfig): string {
  const dims = [cfg.length, cfg.width, cfg.height, cfg.elementSize, cfg.timeSteps];
  if (!dims.every((value) => Number.isFinite(value) && value > 0)) return NO_WORKLOAD_ESTIMATE;
  const nodes =
    (cfg.length / cfg.elementSize) *
    (cfg.width / cfg.elementSize) *
    (cfg.height / cfg.elementSize);
  if (!Number.isFinite(nodes)) return NO_WORKLOAD_ESTIMATE;
  const factor = cfg.elementType.includes("10") || cfg.elementType.includes("27") ? 4 : 1;
  const minutes = Math.max(1, Math.round((nodes * cfg.timeSteps * factor) / 50000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 60);
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

/** Geometria inicial do modo manual — a mesma que a página semeia. */
const DEFAULT_GEOMETRY = { length: 1, width: 1, height: 10, elementSize: 0.5 } as const;

export function ReservoirSelection({ config, onChange }: { config: SimConfig; onChange: (patch: Partial<SimConfig>) => void }) {
  const selectedReservoir = RESERVOIR_EXAMPLES.find(r => r.id === config.reservoirId);
  /**
   * Última geometria digitada à mão.
   *
   * Voltar para "Custom geometry" só limpava `reservoirId` e deixava as
   * dimensões do preset no formulário: o bloco "personalizado" nascia
   * 15.500×5.800×90 m com element size 134,89 enquanto a etiqueta dizia
   * "User-defined block" e os materiais já tinham voltado para Berea.
   */
  const manualGeometry = useRef(
    config.reservoirId
      ? { ...DEFAULT_GEOMETRY }
      : {
          length: config.length,
          width: config.width,
          height: config.height,
          elementSize: config.elementSize,
        },
  );
  useEffect(() => {
    if (config.reservoirId) return;
    manualGeometry.current = {
      length: config.length,
      width: config.width,
      height: config.height,
      elementSize: config.elementSize,
    };
  }, [config.reservoirId, config.length, config.width, config.height, config.elementSize]);

  // Selecionar um reservatório real preenche a geometria e troca o material;
  // "" (Personalizado) volta ao modo manual rocha/fluido E à última geometria
  // manual (ou ao bloco padrão, se nunca houve uma).
  const selectReservoir = (id: string) => {
    if (!id) {
      onChange({ reservoirId: undefined, ...manualGeometry.current });
      return;
    }
    const r = RESERVOIR_EXAMPLES.find((x) => x.id === id);
    if (!r) return;
    onChange({
      reservoirId: id,
      length: r.geometry.length,
      width: r.geometry.width,
      height: r.geometry.height,
      // Preserve the field scale while keeping a real 3D job inside the
      // interactive FEM budget. Analytical display does not use this budget.
      elementSize: Math.ceil(
        Math.max(
          r.geometry.height / 10,
          suggestElementSizeForBudget(r.geometry.length, r.geometry.width, r.geometry.height),
        ) * 100,
      ) / 100,
    });
  };

  return <Panel title="Choose a reservoir" icon={<Box size={16} className="text-accent" />}>
      <SectionLabel>Open data & representative models</SectionLabel>
      <ReservoirGallery
        selectedId={config.reservoirId}
        onSelect={(r) => selectReservoir(r?.id ?? "")}
      />
      {selectedReservoir && (
        <details className="mt-2 rounded-lg border border-subtle bg-elevated p-3 text-[length:var(--text-sm)] leading-normal text-secondary">
          <summary className="cursor-pointer text-accent">About this reservoir</summary>
          <p className="mt-2">{selectedReservoir.description}</p>
          <p className="mt-1.5 text-tertiary">
            {selectedReservoir.reservoirType} ·{" "}
            {selectedReservoir.depth_m.toLocaleString("en-US")} m ·{" "}
            {selectedReservoir.fluidType}
          </p>
          {selectedReservoir.sources[0] && (
            <a
              href={selectedReservoir.sources[0].url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1.5 inline-block text-accent underline-offset-2 hover:underline focus-visible:underline"
            >
              Source: {selectedReservoir.sources[0].title}
            </a>
          )}
        </details>
      )}

  </Panel>;
}
