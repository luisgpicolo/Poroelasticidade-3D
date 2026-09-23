'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Box,
  Grid3X3,
  Layers,
  MapPin,
  Droplets,
  Settings,
  BarChart3,
  ChevronRight,
} from 'lucide-react';
import type { Simulation } from '@/types/simulation';

/* ------------------------------------------------------------------ */
/*  Props                                                              */
/* ------------------------------------------------------------------ */

interface SimulationTreeProps {
  simulation: Simulation;
  activeField: string;
  onFieldSelect: (field: string) => void;
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

/** Leitura de um valor, ou o traço de "não declarado" — nunca um crash. */
function fmt(v: number | number[] | string | undefined): string {
  if (v === undefined || v === null) return '—';
  if (Array.isArray(v)) return `[${v.map((n) => fmt(n)).join(', ')}]`;
  if (typeof v === 'number') {
    if (v === 0) return '0';
    if (Math.abs(v) >= 1e4 || Math.abs(v) < 1e-2) return v.toExponential(2);
    return String(v);
  }
  return String(v);
}

function cap(s: string | undefined): string {
  if (!s) return '—';
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
}

/* ------------------------------------------------------------------ */
/*  Styles (object maps — CSS vars only)                               */
/* ------------------------------------------------------------------ */

const styles = {
  root: {
    background: 'var(--bg-surface)',
    borderRight: '1px solid var(--border-subtle)',
    overflowY: 'auto' as const,
    height: '100%',
    userSelect: 'none' as const,
    display: 'flex',
    flexDirection: 'column' as const,
  },

  header: {
    fontSize: 10,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.08em',
    color: 'var(--text-tertiary)',
    fontWeight: 600,
    padding: '12px 16px',
    borderBottom: '1px solid var(--border-subtle)',
    flexShrink: 0,
  },

  treeWrap: {
    flex: 1,
    overflowY: 'auto' as const,
    paddingTop: 4,
    paddingBottom: 8,
  },
} as const;

/* ------------------------------------------------------------------ */
/*  AnimatedCollapse — smooth max-height transition                    */
/* ------------------------------------------------------------------ */

function AnimatedCollapse({
  open,
  children,
}: {
  open: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [maxH, setMaxH] = useState<number | undefined>(open ? undefined : 0);
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      setMaxH(open ? undefined : 0);
      return;
    }
    const el = ref.current;
    if (!el) return;

    if (open) {
      setMaxH(el.scrollHeight);
      const t = setTimeout(() => setMaxH(undefined), 200);
      return () => clearTimeout(t);
    } else {
      // Force a reflow so the browser sees the current height first
      setMaxH(el.scrollHeight);
      requestAnimationFrame(() => setMaxH(0));
    }
  }, [open]);

  return (
    <div
      ref={ref}
      style={{
        maxHeight: maxH !== undefined ? maxH : 9999,
        overflow: 'hidden',
        transition: 'max-height 200ms ease',
      }}
    >
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  TreeLeaf                                                           */
/* ------------------------------------------------------------------ */

interface TreeLeafProps {
  label: string;
  value?: string;
  depth?: number;
  selected?: boolean;
  onClick?: () => void;
  hasConnector?: boolean;
  isLast?: boolean;
}

function TreeLeaf({
  label,
  value,
  depth = 1,
  selected,
  onClick,
  hasConnector = true,
  isLast = false,
}: TreeLeafProps) {
  const indent = depth * 16;

  return (
    <div
      onClick={onClick}
      style={{
        height: 32,
        display: 'flex',
        alignItems: 'center',
        paddingLeft: indent,
        paddingRight: 12,
        cursor: onClick ? 'pointer' : 'default',
        transition: 'background 150ms',
        background: selected ? 'var(--bg-active)' : undefined,
        borderLeft: selected
          ? '2px solid var(--accent-primary)'
          : '2px solid transparent',
        position: 'relative',
      }}
      onMouseEnter={(e) => {
        if (!selected) e.currentTarget.style.background = 'var(--bg-hover)';
      }}
      onMouseLeave={(e) => {
        if (!selected) e.currentTarget.style.background = '';
      }}
    >
      {/* Tree line connector */}
      {hasConnector && (
        <>
          {/* Vertical line from parent */}
          <span
            style={{
              position: 'absolute',
              left: indent - 10,
              top: 0,
              bottom: isLast ? '50%' : 0,
              width: 1,
              background: 'var(--border-subtle)',
            }}
          />
          {/* Horizontal tick to label */}
          <span
            style={{
              position: 'absolute',
              left: indent - 10,
              top: '50%',
              width: 8,
              height: 1,
              background: 'var(--border-subtle)',
            }}
          />
        </>
      )}

      <span
        style={{
          fontSize: 13,
          color: selected ? 'var(--text-primary)' : 'var(--text-secondary)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          minWidth: 0,
        }}
      >
        {label}
      </span>

      {value !== undefined && (
        <span
          style={{
            fontSize: 13,
            fontFamily: 'var(--font-mono, ui-monospace, monospace)',
            color: 'var(--text-primary)',
            marginLeft: 'auto',
            paddingLeft: 8,
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          {value}
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  TreeNode (collapsible parent)                                      */
/* ------------------------------------------------------------------ */

interface TreeNodeProps {
  icon: React.ReactNode;
  label: string;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  depth?: number;
}

function TreeNode({
  icon,
  label,
  expanded,
  onToggle,
  children,
  depth = 0,
}: TreeNodeProps) {
  const indent = depth * 16 + 8;

  return (
    <div>
      {/* Parent row */}
      <div
        onClick={onToggle}
        style={{
          height: 32,
          display: 'flex',
          alignItems: 'center',
          paddingLeft: indent,
          paddingRight: 12,
          cursor: 'pointer',
          gap: 6,
          transition: 'background 150ms',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.background = 'var(--bg-hover)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.background = '';
        }}
      >
        {/* Chevron */}
        <ChevronRight
          size={12}
          style={{
            color: 'var(--text-tertiary)',
            transition: 'transform 200ms ease',
            transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)',
            flexShrink: 0,
          }}
        />

        {/* Icon */}
        <span
          style={{
            color: expanded
              ? 'var(--accent-primary)'
              : 'var(--text-tertiary)',
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            transition: 'color 200ms ease',
          }}
        >
          {icon}
        </span>

        {/* Label */}
        <span
          style={{
            fontSize: 13,
            color: 'var(--text-secondary)',
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </span>
      </div>

      {/* Children with smooth collapse */}
      <AnimatedCollapse open={expanded}>
        <div style={{ position: 'relative' }}>{children}</div>
      </AnimatedCollapse>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main component                                                     */
/* ------------------------------------------------------------------ */

type NodeKey =
  | 'geometry'
  | 'mesh'
  | 'materials'
  | 'boundary'
  | 'fluid'
  | 'solver'
  | 'postprocess';

export default function SimulationTree({
  simulation,
  activeField,
  onFieldSelect,
}: SimulationTreeProps) {
  const [expanded, setExpanded] = useState<Record<NodeKey, boolean>>({
    geometry: true,
    mesh: false,
    materials: true,
    boundary: true,
    fluid: true,
    solver: false,
    postprocess: true,
  });

  const toggle = useCallback(
    (key: NodeKey) =>
      setExpanded((prev) => ({ ...prev, [key]: !prev[key] })),
    [],
  );

  // Opcionais: a execução listada pelo backend FEniCSx não declara nem
  // material nem solver completos. `fmt` mostra — no lugar do valor ausente.
  const mat = simulation.material_properties ?? {};
  const solver = simulation.solver_settings ?? {};
  const bc = simulation.boundary_conditions;
  const geom = simulation.geometry_parameters;

  // Scalars only — nested objects (e.g. the reservoir structural shape) would
  // stringify as "[object Object]"; the structure gets its own formatted leaf.
  const geomEntries = geom
    ? Object.entries(geom).filter(
        ([, v]) => typeof v === 'number' || typeof v === 'string',
      )
    : [];

  const structureRaw = geom
    ? (geom as unknown as Record<string, unknown>).structure
    : undefined;
  const structure =
    structureRaw && typeof structureRaw === 'object'
      ? (structureRaw as {
          relief_m?: number;
          undulation_m?: number;
          flank_thinning?: number;
          heightmap?: { credit?: string };
        })
      : undefined;
  // Toda a interface é em inglês (CLAUDE.md / DESIGN.md); estas quatro
  // strings tinham ficado em português.
  const structureSummary = structure
    ? structure.heightmap
      ? `real geometry — ${structure.heightmap.credit ?? 'published grid'}`
      : [
          structure.relief_m != null ? `relief ${structure.relief_m} m` : null,
          structure.undulation_m != null ? `undulation ${structure.undulation_m} m` : null,
          structure.flank_thinning != null
            ? `flank thinning ${Math.round(structure.flank_thinning * 100)}%`
            : null,
        ]
          .filter(Boolean)
          .join(' · ')
    : undefined;
  const dispBCs = bc?.displacement ?? [];
  const presBCs = bc?.pressure ?? [];
  const allBCs = [...dispBCs, ...presBCs];

  const postFields = [
    { key: 'displacement', label: 'Displacement' },
    { key: 'pressure', label: 'Pressure' },
    { key: 'von_mises', label: 'Von Mises' },
  ];

  /* Geometry children: type + dynamic params (+ formatted structure) */
  const geomChildren = [
    { label: 'Type', value: cap(simulation.geometry_type) },
    ...geomEntries.map(([k, v]) => ({ label: cap(k), value: fmt(v) })),
    ...(structureSummary
      ? [{ label: 'Structure', value: structureSummary }]
      : []),
  ];

  /* Boundary children */
  const bcChildren =
    allBCs.length > 0
      ? allBCs.map((b) => ({
          label: `${cap(b.type)} (${b.face})`,
          value: fmt(b.value),
        }))
      : [{ label: 'None defined', value: undefined as string | undefined }];

  return (
    <div style={styles.root}>
      {/* Header */}
      <div style={styles.header}>Simulation</div>

      {/* Scrollable tree area */}
      <div style={styles.treeWrap}>
        {/* Geometry */}
        <TreeNode
          icon={<Box size={15} />}
          label="Geometry"
          expanded={expanded.geometry}
          onToggle={() => toggle('geometry')}
        >
          {geomChildren.map((c, i) => (
            <TreeLeaf
              key={c.label}
              label={c.label}
              value={c.value}
              isLast={i === geomChildren.length - 1}
            />
          ))}
        </TreeNode>

        {/* Mesh */}
        <TreeNode
          icon={<Grid3X3 size={15} />}
          label="Mesh"
          expanded={expanded.mesh}
          onToggle={() => toggle('mesh')}
        >
          {/* Era a constante "Tetrahedral, 216 nodes" — desenhada inclusive
              para uma execução HEX8 de 14.896 elementos. Aqui só entra o que
              a própria execução guardou; o que ela não guardou vira travessão. */}
          <TreeLeaf label="Element" value={solver?.element_type?.toUpperCase() ?? '—'} />
          <TreeLeaf
            label="FEM target"
            value={
              typeof solver?.mesh_elements === 'number'
                ? `${solver.mesh_elements.toLocaleString('en-US')} elements`
                : '—'
            }
            isLast
          />
        </TreeNode>

        {/* Materials */}
        <TreeNode
          icon={<Layers size={15} />}
          label="Materials"
          expanded={expanded.materials}
          onToggle={() => toggle('materials')}
        >
          <TreeLeaf label="E" value={fmt(mat.young_modulus)} />
          <TreeLeaf
            label={'\u03BD'}
            value={fmt(mat.poisson_ratio)}
            isLast
          />
        </TreeNode>

        {/* Boundary Conditions */}
        <TreeNode
          icon={<MapPin size={15} />}
          label="Boundary Conditions"
          expanded={expanded.boundary}
          onToggle={() => toggle('boundary')}
        >
          {bcChildren.map((c, i) => (
            <TreeLeaf
              key={`bc-${i}`}
              label={c.label}
              value={c.value}
              isLast={i === bcChildren.length - 1}
            />
          ))}
        </TreeNode>

        {/* Fluid */}
        <TreeNode
          icon={<Droplets size={15} />}
          label="Fluid"
          expanded={expanded.fluid}
          onToggle={() => toggle('fluid')}
        >
          <TreeLeaf label="k" value={fmt(mat.permeability)} />
          <TreeLeaf
            label={'\u03B1'}
            value={fmt(mat.biot_coefficient)}
          />
          <TreeLeaf
            label={'\u03C6'}
            value={fmt(mat.porosity)}
            isLast
          />
        </TreeNode>

        {/* Solver */}
        <TreeNode
          icon={<Settings size={15} />}
          label="Solver"
          expanded={expanded.solver}
          onToggle={() => toggle('solver')}
        >
          <TreeLeaf label="Time steps" value={fmt(solver.time_steps)} />
          <TreeLeaf label="Total time" value={fmt(solver.total_time)} />
          <TreeLeaf
            label="Tolerance"
            value={fmt(solver.convergence_tolerance)}
            isLast
          />
        </TreeNode>

        {/* Post-process */}
        <TreeNode
          icon={<BarChart3 size={15} />}
          label="Post-process"
          expanded={expanded.postprocess}
          onToggle={() => toggle('postprocess')}
        >
          {postFields.map((f, i) => (
            <TreeLeaf
              key={f.key}
              label={f.label}
              selected={activeField === f.key}
              onClick={() => onFieldSelect(f.key)}
              isLast={i === postFields.length - 1}
            />
          ))}
        </TreeNode>
      </div>
    </div>
  );
}
