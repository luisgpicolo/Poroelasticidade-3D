/**
 * SlicePlane — UI control for the cross-section (clipping) plane.
 *
 * Thin presentational wrapper mirroring the cross-section controls of the
 * main viewer (`components/viewer/vtk-viewer.tsx`, where the actual
 * THREE.Plane clipping is applied to the field mesh and wireframe materials).
 * This module-level component only exposes the position control; wiring it to
 * a renderer is up to the hosting viewer.
 */
'use client';

import React from 'react';

export interface SlicePlaneProps {
  axis: 'x' | 'y' | 'z';
  position: number;
  visible: boolean;
  onPositionChange: (position: number) => void;
}

export function SlicePlane({ axis, position, visible, onPositionChange }: SlicePlaneProps) {
  if (!visible) return null;

  return (
    <div
      style={{
        position: 'absolute',
        bottom: 60,
        left: 16,
        background: 'var(--bg-elevated, #1a1a24)',
        border: '1px solid var(--border-subtle, #1e1e2e)',
        borderRadius: 8,
        padding: '8px 12px',
        zIndex: 10,
      }}
    >
      <div
        style={{
          fontSize: 10,
          fontWeight: 500,
          color: 'var(--text-tertiary, #555)',
          marginBottom: 6,
          textTransform: 'uppercase',
          letterSpacing: '0.08em',
        }}
      >
        Plano de corte — eixo {axis.toUpperCase()}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span
          style={{
            fontSize: 11,
            color: 'var(--text-secondary, #a1a1aa)',
          }}
        >
          Posição
        </span>
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(position * 100)}
          onChange={(e) => onPositionChange(Number(e.target.value) / 100)}
          style={{
            flex: 1,
            accentColor: 'var(--accent-primary, #2dd4bf)',
          }}
        />
        <span
          style={{
            fontSize: 10,
            fontFamily: 'var(--font-mono, monospace)',
            color: 'var(--text-secondary, #a1a1aa)',
            minWidth: 30,
            textAlign: 'right',
          }}
        >
          {Math.round(position * 100)}%
        </span>
      </div>
    </div>
  );
}

export default SlicePlane;
