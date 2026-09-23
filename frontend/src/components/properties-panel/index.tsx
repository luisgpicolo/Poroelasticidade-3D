'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Simulation } from '@/types/simulation';

/* ─── Props ──────────────────────────────────────────────────────── */

interface PropertiesPanelProps {
  simulation: Simulation;
  fieldMin?: number;
  fieldMax?: number;
  activeField?: string;
  maxDisplacement?: number;
  maxPressure?: number;
  maxVonMises?: number;
}

/* ─── Constants ──────────────────────────────────────────────────── */

/* Tokens do tema, nunca hex cru: o azul que estava em "running" pertence à
   lista de cores proibidas do projeto, e os outros três divergiam da paleta.
   Mantida a distinção original entre "pending" (âmbar) e "running" (ciano) —
   o design system usa o mesmo ciano nos dois, e colapsá-los perderia
   informação na lista de simulações. */
const STATUS_COLORS: Record<string, string> = {
  pending: 'var(--status-warning)',
  running: 'var(--status-running)',
  completed: 'var(--status-success)',
  failed: 'var(--status-error)',
};

/* ─── Formatters ─────────────────────────────────────────────────── */

function fmtDate(iso?: string): string {
  if (!iso) return '\u2014';
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtSci(v?: number | null): string {
  if (v === undefined || v === null) return '\u2014';
  return v.toExponential(2);
}

function fmtFixed(v?: number | null, d = 4): string {
  if (v === undefined || v === null) return '\u2014';
  return v.toFixed(d);
}

/** Elemento que ESTA execução usou — era a constante "P2-P1 TH" para todas. */
function elementLabel(solver: Simulation['solver_settings']): string {
  return solver?.element_type ? solver.element_type.toUpperCase() : '—';
}

/** Acoplamento que ESTA rota de cálculo aplica — era sempre "Monolithic". */
function couplingLabel(solver: Simulation['solver_settings']): string {
  const physics = (solver as { physics_model?: string } | undefined)?.physics_model;
  if (solver?.solver_type === 'analytical_terzaghi' || physics === 'confined_columns') {
    return 'Terzaghi 1-D confined (per column)';
  }
  if (!solver?.solver_type) return '—';
  return 'Monolithic (Biot 3D)';
}

/** Linhas CSV do que o painel mostra — nada de campo inventado. */
export function buildSummaryCsv(
  simulation: Simulation,
  results: { maxDisplacement?: number; maxPressure?: number; maxVonMises?: number },
): string {
  const mat = simulation.material_properties;
  const solver = simulation.solver_settings;
  const rows: [string, string, string][] = [
    ['simulation_id', simulation.id, ''],
    ['name', simulation.name, ''],
    ['status', simulation.status, ''],
    ['created_at', simulation.created_at, 'ISO 8601'],
    ['completed_at', simulation.completed_at ?? '', 'ISO 8601'],
    ['young_modulus', String(mat?.young_modulus ?? ''), 'Pa'],
    ['poisson_ratio', String(mat?.poisson_ratio ?? ''), ''],
    ['permeability', String(mat?.permeability ?? ''), 'm^2'],
    ['biot_coefficient', String(mat?.biot_coefficient ?? ''), ''],
    ['porosity', String(mat?.porosity ?? ''), ''],
    ['fluid_viscosity', String(mat?.fluid_viscosity ?? ''), 'Pa.s'],
    ['time_steps', String(solver?.time_steps ?? ''), ''],
    ['total_time', String(solver?.total_time ?? ''), 's'],
    ['convergence_tolerance', String(solver?.convergence_tolerance ?? ''), ''],
    ['element_type', solver?.element_type ?? '', ''],
    ['solver_type', solver?.solver_type ?? '', ''],
    ['max_displacement', results.maxDisplacement?.toExponential(6) ?? '', 'm'],
    ['max_pressure', results.maxPressure?.toExponential(6) ?? '', 'Pa'],
    ['max_von_mises', results.maxVonMises?.toExponential(6) ?? '', 'Pa'],
  ];
  const escape = (v: string) =>
    /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  return ['property,value,unit', ...rows.map((r) => r.map(escape).join(','))].join(
    '\r\n',
  );
}

/** Entrega o arquivo ao navegador; sem `URL.createObjectURL` não há download. */
function downloadCsv(filename: string, csv: string): void {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/* ─── Section (accordion) ────────────────────────────────────────── */

function Section({
  title,
  defaultOpen = true,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | undefined>(
    defaultOpen ? undefined : 0,
  );

  /* measure content height whenever children change */
  const measure = useCallback(() => {
    if (bodyRef.current) {
      setHeight(open ? bodyRef.current.scrollHeight : 0);
    }
  }, [open]);

  useEffect(measure, [measure, children]);

  const toggle = () => {
    if (open && bodyRef.current) {
      /* collapse: snapshot current height first so transition fires */
      setHeight(bodyRef.current.scrollHeight);
      requestAnimationFrame(() => setHeight(0));
    } else if (bodyRef.current) {
      setHeight(bodyRef.current.scrollHeight);
    }
    setOpen((o) => !o);
  };

  const onTransitionEnd = () => {
    if (open) setHeight(undefined); /* allow natural sizing */
  };

  return (
    <div>
      {/* header — 36px */}
      <button
        onClick={toggle}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          width: '100%',
          height: 36,
          padding: '0 16px',
          background: 'none',
          border: 'none',
          borderBottom: '1px solid var(--border-subtle)',
          cursor: 'pointer',
          userSelect: 'none',
        }}
      >
        <ChevronRight
          size={12}
          style={{
            color: 'var(--text-primary)',
            transform: open ? 'rotate(90deg)' : 'rotate(0deg)',
            transition: 'transform 200ms ease',
            flexShrink: 0,
          }}
        />
        <span
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: 'var(--text-primary)',
            whiteSpace: 'nowrap',
          }}
        >
          {title}
        </span>
      </button>

      {/* body — animated max-height */}
      <div
        ref={bodyRef}
        onTransitionEnd={onTransitionEnd}
        style={{
          maxHeight: height !== undefined ? height : 'none',
          overflow: 'hidden',
          transition: 'max-height 250ms ease',
        }}
      >
        {children}
      </div>
    </div>
  );
}

/* ─── Row ────────────────────────────────────────────────────────── */

function Row({
  label,
  value,
  mono = true,
  accent = false,
  index = 0,
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
  accent?: boolean;
  index?: number;
}) {
  const [hovered, setHovered] = useState(false);

  const bg = hovered
    ? 'var(--bg-hover)'
    : index % 2 === 0
      ? 'var(--bg-surface)'
      : 'var(--bg-base, var(--bg-surface))';

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        height: 28,
        padding: '0 16px',
        background: bg,
        transition: 'background 150ms ease',
      }}
    >
      <span
        style={{
          fontSize: 12,
          color: 'var(--text-tertiary)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {label}
      </span>
      <span
        style={{
          fontSize: 12,
          color: accent
            ? 'var(--color-accent, #2dd4bf)'
            : 'var(--text-primary)',
          fontFamily: mono ? 'var(--font-mono, monospace)' : 'inherit',
          fontVariantNumeric: mono ? 'tabular-nums' : undefined,
          whiteSpace: 'nowrap',
          marginLeft: 12,
        }}
      >
        {value}
      </span>
    </div>
  );
}

/* ─── Ghost button ───────────────────────────────────────────────── */

function GhostButton({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick?: () => void;
}) {
  // Hover em CSS (`:hover`), nunca em estado de React: a regra do projeto
  // existe porque o estado repinta o componente inteiro a cada passagem do
  // ponteiro.
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-sm border border-subtle bg-transparent px-2.5 font-mono text-[11px] leading-5 text-tertiary transition-colors hover:text-primary focus-visible:text-primary"
    >
      {children}
    </button>
  );
}

/* ─── Status dot + label ─────────────────────────────────────────── */

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: '50%',
          background: STATUS_COLORS[status] ?? '#888',
          flexShrink: 0,
        }}
      />
      <span style={{ fontSize: 12, color: 'var(--text-primary)' }}>
        {status.charAt(0).toUpperCase() + status.slice(1)}
      </span>
    </span>
  );
}

/* ─── Main panel ─────────────────────────────────────────────────── */

export default function PropertiesPanel({
  simulation,
  fieldMin,
  fieldMax,
  activeField,
  maxDisplacement,
  maxPressure,
  maxVonMises,
}: PropertiesPanelProps) {
  // Ambos são opcionais: uma execução listada pelo backend FEniCSx chega sem
  // eles. Um objeto vazio faz cada leitura cair no traço de "não declarado".
  const mat = simulation.material_properties ?? {};
  const solver = simulation.solver_settings ?? {};

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: 'var(--bg-surface)',
        borderLeft: '1px solid var(--border-subtle)',
        overflowY: 'auto',
        padding: 0,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* ── Header ───────────────────────────────── */}
      <div
        style={{
          padding: '12px 16px',
          borderBottom: '1px solid var(--border-subtle)',
          flexShrink: 0,
        }}
      >
        <span
          style={{
            fontSize: 10,
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '0.08em',
            color: 'var(--text-tertiary)',
          }}
        >
          PROPERTIES
        </span>
      </div>

      {/* ── Sections ─────────────────────────────── */}
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {/* Info */}
        <Section title="Info">
          <Row
            label="Status"
            value={<StatusBadge status={simulation.status} />}
            mono={false}
            index={0}
          />
          <Row label="Created" value={fmtDate(simulation.created_at)} index={1} />
          <Row label="Finished" value={fmtDate(simulation.completed_at)} index={2} />
        </Section>

        {/* Material */}
        <Section title="Material">
          <Row label="E" value={fmtSci(mat.young_modulus)} index={0} />
          <Row label={'\u03BD'} value={fmtFixed(mat.poisson_ratio)} index={1} />
          <Row label="k" value={fmtSci(mat.permeability)} index={2} />
          <Row label={'\u03B1'} value={fmtFixed(mat.biot_coefficient)} index={3} />
          <Row label={'\u03C6'} value={fmtFixed(mat.porosity)} index={4} />
          <Row label={'\u03BC'} value={fmtSci(mat.fluid_viscosity)} index={5} />
        </Section>

        {/* Solver */}
        <Section title="Solver">
          <Row label="Steps" value={solver.time_steps} index={0} />
          <Row label="Time" value={fmtSci(solver.total_time)} index={1} />
          <Row label="Tolerance" value={fmtSci(solver.convergence_tolerance)} index={2} />
          <Row label="Element type" value={elementLabel(solver)} index={3} />
          <Row label="Coupling" value={couplingLabel(solver)} index={4} />
        </Section>

        {/* Results */}
        <Section title="Results">
          <Row
            label="Max Displacement"
            value={fmtSci(maxDisplacement)}
            accent
            index={0}
          />
          <Row
            label="Max Pressure"
            value={fmtSci(maxPressure)}
            accent
            index={1}
          />
          <Row
            label="Max Von Mises"
            value={fmtSci(maxVonMises)}
            accent
            index={2}
          />

          {/* Export — só o que existe de verdade. O botão HDF5 saiu: não há
              escritor de HDF5 no produto, e um botão que não faz nada ao ser
              clicado é pior que a ausência dele. */}
          <div
            style={{
              display: 'flex',
              gap: 8,
              padding: '8px 16px',
            }}
          >
            <GhostButton
              onClick={() =>
                downloadCsv(
                  `${simulation.id}-summary.csv`,
                  buildSummaryCsv(simulation, {
                    maxDisplacement,
                    maxPressure,
                    maxVonMises,
                  }),
                )
              }
            >
              Download CSV
            </GhostButton>
          </div>
        </Section>

        {/* Validation — collapsed by default */}
        <Section title="Validation" defaultOpen={false}>
          <div style={{ padding: '8px 16px' }}>
            <p
              style={{
                fontSize: 12,
                color: 'var(--text-tertiary)',
                lineHeight: 1.6,
                margin: 0,
              }}
            >
              Comparison with analytical solution
            </p>
          </div>
        </Section>
      </div>
    </div>
  );
}
