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
  const [hovered, setHovered] = useState(false);

  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        fontSize: 11,
        lineHeight: '20px',
        padding: '2px 10px',
        borderRadius: 4,
        border: '1px solid var(--border-subtle)',
        background: 'transparent',
        color: hovered ? 'var(--text-primary)' : 'var(--text-tertiary)',
        cursor: 'pointer',
        fontFamily: 'var(--font-mono, monospace)',
        transition: 'color 150ms ease',
      }}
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
  const mat = simulation.material_properties;
  const solver = simulation.solver_settings;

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
          <Row label="Element type" value="P2-P1 TH" index={3} />
          <Row label="Coupling" value="Monolithic" index={4} />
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

          {/* Export buttons */}
          <div
            style={{
              display: 'flex',
              gap: 8,
              padding: '8px 16px',
            }}
          >
            <GhostButton>HDF5</GhostButton>
            <GhostButton>CSV</GhostButton>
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
