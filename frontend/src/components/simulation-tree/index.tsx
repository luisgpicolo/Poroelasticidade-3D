'use client';

import React, { useState } from 'react';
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

interface SimulationTreeProps {
  simulation: Simulation;
  activeField: string;
  onFieldSelect: (field: string) => void;
}

/* ------------------------------------------------------------------ */
/*  Small helpers                                                      */
/* ------------------------------------------------------------------ */

function formatValue(v: number | number[] | string): string {
  if (Array.isArray(v)) return `[${v.join(', ')}]`;
  if (typeof v === 'number') {
    if (Math.abs(v) < 0.001 && v !== 0) return v.toExponential(2);
    return String(v);
  }
  return String(v);
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/* ------------------------------------------------------------------ */
/*  Tree‑item                                                          */
/* ------------------------------------------------------------------ */

interface TreeLeafProps {
  label: string;
  value?: string;
  depth?: number;
  selected?: boolean;
  onClick?: () => void;
}

function TreeLeaf({ label, value, depth = 1, selected, onClick }: TreeLeafProps) {
  return (
    <div
      onClick={onClick}
      style={{
        height: 32,
        display: 'flex',
        alignItems: 'center',
        paddingLeft: depth * 12,
        paddingRight: 8,
        cursor: onClick ? 'pointer' : 'default',
        transition: 'background 150ms',
        background: selected ? 'var(--bg-active)' : undefined,
        borderLeft: selected ? '2px solid var(--accent-primary)' : '2px solid transparent',
      }}
      className="hover:bg-[var(--bg-hover)]"
    >
      <span
        style={{
          fontSize: 13,
          color: selected ? 'var(--text-primary)' : 'var(--text-secondary)',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </span>
      {value !== undefined && (
        <span
          style={{
            fontSize: 13,
            color: 'var(--text-primary)',
            marginLeft: 'auto',
            paddingLeft: 8,
            whiteSpace: 'nowrap',
          }}
          className="font-mono"
        >
          {value}
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Collapsible parent node                                            */
/* ------------------------------------------------------------------ */

interface TreeNodeProps {
  icon: React.ReactNode;
  label: string;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

function TreeNode({ icon, label, expanded, onToggle, children }: TreeNodeProps) {
  return (
    <div>
      <div
        onClick={onToggle}
        style={{
          height: 32,
          display: 'flex',
          alignItems: 'center',
          paddingLeft: 4,
          paddingRight: 8,
          cursor: 'pointer',
          gap: 6,
          transition: 'background 150ms',
        }}
        className="hover:bg-[var(--bg-hover)]"
      >
        <ChevronRight
          size={14}
          style={{
            color: 'var(--text-tertiary)',
            transition: 'transform 150ms',
            transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)',
            flexShrink: 0,
          }}
        />
        <span style={{ color: 'var(--text-tertiary)', flexShrink: 0, display: 'flex' }}>
          {icon}
        </span>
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
      {expanded && <div>{children}</div>}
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

  const toggle = (key: NodeKey) =>
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  const mat = simulation.material_properties;
  const solver = simulation.solver_settings;
  const bc = simulation.boundary_conditions;
  const geom = simulation.geometry_parameters;

  const postFields = [
    { key: 'displacement', label: 'Displacement' },
    { key: 'pressure', label: 'Pressure' },
    { key: 'von_mises', label: 'Von Mises' },
  ];

  return (
    <div
      style={{
        background: 'var(--bg-surface)',
        borderRight: '1px solid var(--border-subtle)',
        overflowY: 'auto',
        height: '100%',
        userSelect: 'none',
      }}
    >
      {/* Header */}
      <div
        style={{
          fontSize: 11,
          textTransform: 'uppercase',
          letterSpacing: '0.05em',
          color: 'var(--text-tertiary)',
          fontWeight: 600,
          padding: '12px 12px 8px',
        }}
      >
        Simulation Setup
      </div>

      {/* Geometry */}
      <TreeNode
        icon={<Box size={16} />}
        label="Geometry"
        expanded={expanded.geometry}
        onToggle={() => toggle('geometry')}
      >
        <TreeLeaf label="Type" value={capitalize(simulation.geometry_type)} />
        {geom &&
          Object.entries(geom).map(([k, v]) => (
            <TreeLeaf key={k} label={capitalize(k)} value={formatValue(v)} />
          ))}
      </TreeNode>

      {/* Mesh */}
      <TreeNode
        icon={<Grid3X3 size={16} />}
        label="Mesh"
        expanded={expanded.mesh}
        onToggle={() => toggle('mesh')}
      >
        <TreeLeaf label="Type" value="Tetrahedral" />
        <TreeLeaf label="Nodes" value="216 nodes" />
      </TreeNode>

      {/* Materials */}
      <TreeNode
        icon={<Layers size={16} />}
        label="Materials"
        expanded={expanded.materials}
        onToggle={() => toggle('materials')}
      >
        <TreeLeaf label="Young's Modulus" value={formatValue(mat.young_modulus)} />
        <TreeLeaf label="Poisson's Ratio" value={formatValue(mat.poisson_ratio)} />
      </TreeNode>

      {/* Boundary Conditions */}
      <TreeNode
        icon={<MapPin size={16} />}
        label="Boundary Conditions"
        expanded={expanded.boundary}
        onToggle={() => toggle('boundary')}
      >
        {bc?.displacement.map((d, i) => (
          <TreeLeaf
            key={`disp-${i}`}
            label={`Displacement (${d.face})`}
            value={formatValue(d.value)}
          />
        ))}
        {bc?.pressure.map((p, i) => (
          <TreeLeaf
            key={`pres-${i}`}
            label={`Pressure (${p.face})`}
            value={formatValue(p.value)}
          />
        ))}
        {(!bc || (bc.displacement.length === 0 && bc.pressure.length === 0)) && (
          <TreeLeaf label="None defined" />
        )}
      </TreeNode>

      {/* Fluid Properties */}
      <TreeNode
        icon={<Droplets size={16} />}
        label="Fluid Properties"
        expanded={expanded.fluid}
        onToggle={() => toggle('fluid')}
      >
        <TreeLeaf label="Permeability" value={formatValue(mat.permeability)} />
        <TreeLeaf label="Biot Coefficient" value={formatValue(mat.biot_coefficient)} />
        <TreeLeaf label="Porosity" value={formatValue(mat.porosity)} />
      </TreeNode>

      {/* Solver */}
      <TreeNode
        icon={<Settings size={16} />}
        label="Solver"
        expanded={expanded.solver}
        onToggle={() => toggle('solver')}
      >
        <TreeLeaf label="Time Steps" value={formatValue(solver.time_steps)} />
        <TreeLeaf label="Total Time" value={formatValue(solver.total_time)} />
        <TreeLeaf label="Tolerance" value={formatValue(solver.convergence_tolerance)} />
      </TreeNode>

      {/* Post-process */}
      <TreeNode
        icon={<BarChart3 size={16} />}
        label="Post-process"
        expanded={expanded.postprocess}
        onToggle={() => toggle('postprocess')}
      >
        {postFields.map((f) => (
          <TreeLeaf
            key={f.key}
            label={f.label}
            selected={activeField === f.key}
            onClick={() => onFieldSelect(f.key)}
          />
        ))}
      </TreeNode>
    </div>
  );
}
