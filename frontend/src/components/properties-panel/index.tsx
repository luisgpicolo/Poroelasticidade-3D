'use client';

import React, { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Simulation } from '@/types/simulation';

interface PropertiesPanelProps {
  simulation: Simulation;
  fieldMin?: number;
  fieldMax?: number;
  activeField?: string;
}

const statusColors: Record<string, string> = {
  pending: '#f59e0b',
  running: '#3b82f6',
  completed: '#22c55e',
  failed: '#ef4444',
};

function formatDate(dateStr?: string): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatSci(value?: number): string {
  if (value === undefined || value === null) return '—';
  return value.toExponential(2);
}

function formatNum(value?: number, decimals = 4): string {
  if (value === undefined || value === null) return '—';
  if (Math.abs(value) >= 1e4 || (Math.abs(value) < 1e-2 && value !== 0)) {
    return value.toExponential(2);
  }
  return value.toFixed(decimals);
}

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

  return (
    <div style={{ marginBottom: 4 }}>
      <button
        onClick={() => setOpen(!open)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          width: '100%',
          height: 40,
          background: 'none',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
        }}
      >
        <ChevronRight
          size={14}
          style={{
            color: 'var(--text-primary)',
            transform: open ? 'rotate(90deg)' : 'rotate(0deg)',
            transition: 'transform 200ms',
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
        <span
          style={{
            flexGrow: 1,
            height: 1,
            background: 'var(--border-subtle)',
          }}
        />
      </button>
      {open && <div style={{ paddingLeft: 22 }}>{children}</div>}
    </div>
  );
}

function Row({ label, value, mono = true }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        height: 28,
        paddingLeft: 4,
        paddingRight: 4,
        borderRadius: 4,
      }}
      className="property-row"
    >
      <span style={{ fontSize: 13, color: 'var(--text-tertiary)' }}>{label}</span>
      <span
        style={{
          fontSize: 13,
          color: 'var(--text-primary)',
          fontFamily: mono ? 'var(--font-mono, monospace)' : 'inherit',
        }}
      >
        {value}
      </span>
    </div>
  );
}

export default function PropertiesPanel({
  simulation,
  fieldMin,
  fieldMax,
  activeField,
}: PropertiesPanelProps) {
  const mat = simulation.material_properties;
  const solver = simulation.solver_settings;

  return (
    <div
      style={{
        background: 'var(--bg-surface)',
        borderLeft: '1px solid var(--border-subtle)',
        overflowY: 'auto',
        padding: 16,
        height: '100%',
      }}
    >
      <style>{`
        .property-row:hover {
          background: var(--bg-hover);
        }
        .export-btn {
          font-size: 11px;
          padding: 4px 10px;
          border-radius: 4px;
          border: 1px solid var(--border-subtle);
          background: var(--bg-surface);
          color: var(--text-secondary, var(--text-primary));
          cursor: pointer;
          font-family: var(--font-mono, monospace);
        }
        .export-btn:hover {
          background: var(--bg-hover);
        }
      `}</style>

      {/* Simulation Info */}
      <Section title="Simulation Info">
        <Row
          label="Status"
          value={
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: statusColors[simulation.status] ?? '#888',
                  display: 'inline-block',
                }}
              />
              {simulation.status.charAt(0).toUpperCase() + simulation.status.slice(1)}
            </span>
          }
          mono={false}
        />
        <Row label="Created" value={formatDate(simulation.created_at)} mono={false} />
        <Row label="Finished" value={formatDate(simulation.completed_at)} mono={false} />
      </Section>

      {/* Material Properties */}
      <Section title="Material Properties">
        <Row label="Young's Modulus" value={formatSci(mat.young_modulus)} />
        <Row label="Poisson's Ratio" value={mat.poisson_ratio.toFixed(4)} />
        <Row label="Permeability" value={formatSci(mat.permeability)} />
        <Row label="Biot Coefficient" value={mat.biot_coefficient.toFixed(4)} />
        <Row label="Porosity" value={mat.porosity.toFixed(4)} />
        <Row label="Fluid Viscosity" value={formatSci(mat.fluid_viscosity)} />
      </Section>

      {/* Solver Configuration */}
      <Section title="Solver Configuration">
        <Row label="Time Steps" value={solver.time_steps} />
        <Row label="Total Time" value={formatNum(solver.total_time)} />
        <Row label="Tolerance" value={formatSci(solver.convergence_tolerance)} />
        <Row label="Element Type" value="P2-P1 TH" />
        <Row label="Coupling" value="Monolithic" />
        <Row label="Preconditioner" value="FieldSplit" />
      </Section>

      {/* Results Summary */}
      <Section title="Results Summary">
        <Row label="Max Displacement" value={fieldMax !== undefined ? formatSci(fieldMax) : '—'} />
        <Row label="Min Pressure" value={fieldMin !== undefined ? formatSci(fieldMin) : '—'} />
        <Row label="Max Pressure" value={fieldMax !== undefined ? formatSci(fieldMax) : '—'} />
        <Row label="Max Von Mises" value={fieldMax !== undefined ? formatSci(fieldMax) : '—'} />
        <Row label="Mass Balance Error" value={fieldMin !== undefined ? formatSci(fieldMin) : '—'} />
        <div
          style={{
            display: 'flex',
            gap: 8,
            marginTop: 8,
            marginBottom: 4,
          }}
        >
          <button className="export-btn">Export VTK</button>
          <button className="export-btn">Export CSV</button>
        </div>
      </Section>

      {/* Validation */}
      <Section title="Validation" defaultOpen={false}>
        <p
          style={{
            fontSize: 13,
            color: 'var(--text-tertiary)',
            lineHeight: 1.5,
            margin: '4px 0 8px 4px',
          }}
        >
          Comparison with Terzaghi analytical solution available after completion.
        </p>
      </Section>
    </div>
  );
}
