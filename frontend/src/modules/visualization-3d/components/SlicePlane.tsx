/**
 * SlicePlane — interactive slicing plane for cross-section visualization.
 * Placeholder component for future implementation.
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
        background: 'var(--bg-elevated, rgba(30,30,30,0.85))',
        border: '1px solid var(--border-subtle, #333)',
        borderRadius: 8,
        padding: '8px 12px',
        zIndex: 10,
      }}
    >
      <div
        style={{
          fontSize: 11,
          fontWeight: 600,
          color: 'var(--text-secondary)',
          marginBottom: 6,
          textTransform: 'uppercase',
          letterSpacing: '0.05em',
        }}
      >
        Slice: {axis.toUpperCase()} Plane
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={position * 100}
        onChange={(e) => onPositionChange(Number(e.target.value) / 100)}
        style={{
          width: '100%',
          accentColor: 'var(--accent-primary)',
        }}
      />
      <div
        style={{
          fontSize: 10,
          fontFamily: 'var(--font-mono)',
          color: 'var(--text-tertiary)',
          textAlign: 'center',
          marginTop: 2,
        }}
      >
        {(position * 100).toFixed(0)}%
      </div>
    </div>
  );
}

export default SlicePlane;
