'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import type { MeshData, ColormapName } from './index';
import { applyColormap, fieldMinMax } from './index';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SliceAxis = 'XY' | 'XZ' | 'YZ';

export interface SlicePlaneConfig {
  id: string;
  axis: SliceAxis;
  position: number; // normalized 0-1
  visible: boolean;
  color: string;
}

interface SlicePlaneProps {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  colormap: ColormapName;
  planes: SlicePlaneConfig[];
  onPlanesChange: (planes: SlicePlaneConfig[]) => void;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function computeMeshBounds(vertices: number[]) {
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < vertices.length; i += 3) {
    const x = vertices[i], y = vertices[i + 1], z = vertices[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

/** Compute field values along a slice plane at the given axis position.
 * Returns { points, values } where points are the 2D positions on the slice
 * and values are interpolated field values.
 */
function computeSliceData(
  meshData: MeshData,
  activeField: string,
  currentStepIndex: number,
  axis: SliceAxis,
  normalizedPos: number
) {
  const bounds = computeMeshBounds(meshData.vertices);
  const fieldSteps = meshData.fields[activeField];
  if (!fieldSteps) return null;

  const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
  const fieldData = fieldSteps[stepIdx];
  if (!fieldData) return null;

  let sliceValue: number;
  let axisIndex: number;

  switch (axis) {
    case 'XY':
      sliceValue = bounds.minZ + normalizedPos * (bounds.maxZ - bounds.minZ);
      axisIndex = 2; // z
      break;
    case 'XZ':
      sliceValue = bounds.minY + normalizedPos * (bounds.maxY - bounds.minY);
      axisIndex = 1; // y
      break;
    case 'YZ':
      sliceValue = bounds.minX + normalizedPos * (bounds.maxX - bounds.minX);
      axisIndex = 0; // x
      break;
  }

  // Find vertices near the slice plane
  const tolerance = Math.max(
    bounds.maxX - bounds.minX,
    bounds.maxY - bounds.minY,
    bounds.maxZ - bounds.minZ
  ) * 0.05;

  const nearbyVertices: { index: number; coord0: number; coord1: number; value: number; dist: number }[] = [];

  const nVerts = Math.floor(meshData.vertices.length / 3);
  for (let i = 0; i < nVerts; i++) {
    const dist = Math.abs(meshData.vertices[i * 3 + axisIndex] - sliceValue);
    if (dist <= tolerance && i < fieldData.length) {
      let coord0: number, coord1: number;
      switch (axis) {
        case 'XY':
          coord0 = meshData.vertices[i * 3]; // x
          coord1 = meshData.vertices[i * 3 + 1]; // y
          break;
        case 'XZ':
          coord0 = meshData.vertices[i * 3]; // x
          coord1 = meshData.vertices[i * 3 + 2]; // z
          break;
        case 'YZ':
          coord0 = meshData.vertices[i * 3 + 1]; // y
          coord1 = meshData.vertices[i * 3 + 2]; // z
          break;
      }
      nearbyVertices.push({ index: i, coord0, coord1, value: fieldData[i], dist });
    }
  }

  return nearbyVertices;
}

let nextPlaneId = 1;

// ---------------------------------------------------------------------------
// SlicePlanePreview (renders slice data as a small inline canvas)
// ---------------------------------------------------------------------------

function SlicePlanePreview({
  meshData,
  activeField,
  currentStepIndex,
  colormap,
  plane,
}: {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  colormap: ColormapName;
  plane: SlicePlaneConfig;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !plane.visible) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const data = computeSliceData(meshData, activeField, currentStepIndex, plane.axis, plane.position);
    if (!data || data.length === 0) {
      ctx.fillStyle = '#333';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#888';
      ctx.font = '10px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('No data', w / 2, h / 2);
      return;
    }

    // Compute ranges
    let minC0 = Infinity, maxC0 = -Infinity;
    let minC1 = Infinity, maxC1 = -Infinity;
    let minV = Infinity, maxV = -Infinity;
    for (const v of data) {
      if (v.coord0 < minC0) minC0 = v.coord0;
      if (v.coord0 > maxC0) maxC0 = v.coord0;
      if (v.coord1 < minC1) minC1 = v.coord1;
      if (v.coord1 > maxC1) maxC1 = v.coord1;
      if (v.value < minV) minV = v.value;
      if (v.value > maxV) maxV = v.value;
    }

    const rangeC0 = maxC0 - minC0 || 1;
    const rangeC1 = maxC1 - minC1 || 1;
    const rangeV = maxV - minV || 1;

    ctx.fillStyle = '#1a1a22';
    ctx.fillRect(0, 0, w, h);

    // Draw each point
    for (const v of data) {
      const px = ((v.coord0 - minC0) / rangeC0) * (w - 8) + 4;
      const py = h - (((v.coord1 - minC1) / rangeC1) * (h - 8) + 4);
      const t = (v.value - minV) / rangeV;
      const [r, g, b] = applyColormap(t, colormap);

      ctx.beginPath();
      ctx.arc(px, py, 2, 0, Math.PI * 2);
      ctx.fillStyle = `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
      ctx.fill();
    }

    // Labels
    ctx.fillStyle = '#888';
    ctx.font = '9px monospace';
    ctx.textAlign = 'left';
    const axisLabels: Record<SliceAxis, [string, string]> = {
      XY: ['X', 'Y'],
      XZ: ['X', 'Z'],
      YZ: ['Y', 'Z'],
    };
    const [l0, l1] = axisLabels[plane.axis];
    ctx.fillText(l0, 2, h - 2);
    ctx.textAlign = 'right';
    ctx.fillText(l1, w - 2, 10);
  }, [meshData, activeField, currentStepIndex, colormap, plane]);

  return (
    <canvas
      ref={canvasRef}
      width={160}
      height={100}
      style={{
        width: '100%',
        height: 100,
        borderRadius: 4,
        border: `1px solid ${plane.visible ? plane.color : '#333'}`,
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// SlicePlane Panel
// ---------------------------------------------------------------------------

export function SlicePlane({
  meshData,
  activeField,
  currentStepIndex,
  colormap,
  planes,
  onPlanesChange,
}: SlicePlaneProps) {
  const addPlane = useCallback((axis: SliceAxis) => {
    const newPlane: SlicePlaneConfig = {
      id: `slice-${nextPlaneId++}`,
      axis,
      position: 0.5,
      visible: true,
      color: ['#e74c3c', '#3498db', '#2ecc71', '#f39c12'][planes.length % 4],
    };
    onPlanesChange([...planes, newPlane]);
  }, [planes, onPlanesChange]);

  const removePlane = useCallback((id: string) => {
    onPlanesChange(planes.filter((p) => p.id !== id));
  }, [planes, onPlanesChange]);

  const updatePlane = useCallback((id: string, updates: Partial<SlicePlaneConfig>) => {
    onPlanesChange(
      planes.map((p) => (p.id === id ? { ...p, ...updates } : p))
    );
  }, [planes, onPlanesChange]);

  const bounds = useMemo(() => computeMeshBounds(meshData.vertices), [meshData.vertices]);

  const fieldSteps = meshData.fields[activeField];
  const stepIdx = fieldSteps ? Math.min(currentStepIndex, fieldSteps.length - 1) : 0;
  const fieldData = fieldSteps?.[stepIdx];
  const stats = fieldData ? fieldMinMax(fieldData) : { min: 0, max: 0 };

  return (
    <div
      style={{
        position: 'absolute',
        left: 52,
        top: 10,
        width: 220,
        maxHeight: 'calc(100% - 80px)',
        overflowY: 'auto',
        background: 'var(--bg-elevated, rgba(20,20,24,0.95))',
        border: '1px solid var(--border-subtle, #333)',
        borderRadius: 10,
        padding: 12,
        zIndex: 15,
        backdropFilter: 'blur(12px)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary, #e8e8ec)' }}>
          Slice Planes
        </span>
      </div>

      {/* Add buttons */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 10 }}>
        {(['XY', 'XZ', 'YZ'] as SliceAxis[]).map((axis) => (
          <button
            key={axis}
            onClick={() => addPlane(axis)}
            style={{
              flex: 1,
              padding: '4px 6px',
              fontSize: 11,
              fontFamily: 'var(--font-mono, monospace)',
              fontWeight: 500,
              border: '1px solid var(--border-subtle, #333)',
              borderRadius: 5,
              background: 'var(--bg-surface, #1a1a22)',
              color: 'var(--text-secondary, #a1a1aa)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
            }}
          >
            <Plus size={10} />
            {axis}
          </button>
        ))}
      </div>

      {/* Plane list */}
      {planes.length === 0 && (
        <p style={{ fontSize: 11, color: 'var(--text-tertiary, #666)', textAlign: 'center', padding: 10 }}>
          Click a button above to add a slice plane
        </p>
      )}

      {planes.map((plane) => {
        const getWorldPos = (): string => {
          switch (plane.axis) {
            case 'XY':
              return `Z = ${(bounds.minZ + plane.position * (bounds.maxZ - bounds.minZ)).toFixed(3)}`;
            case 'XZ':
              return `Y = ${(bounds.minY + plane.position * (bounds.maxY - bounds.minY)).toFixed(3)}`;
            case 'YZ':
              return `X = ${(bounds.minX + plane.position * (bounds.maxX - bounds.minX)).toFixed(3)}`;
          }
        };

        return (
          <div
            key={plane.id}
            style={{
              padding: 8,
              marginBottom: 6,
              borderRadius: 6,
              border: `1px solid ${plane.visible ? plane.color + '40' : '#333'}`,
              background: plane.visible ? `${plane.color}08` : 'transparent',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{
                fontSize: 11,
                fontWeight: 600,
                fontFamily: 'var(--font-mono, monospace)',
                color: plane.color,
              }}>
                {plane.axis} Plane
              </span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  onClick={() => updatePlane(plane.id, { visible: !plane.visible })}
                  style={{
                    width: 22,
                    height: 22,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: 'none',
                    background: 'none',
                    color: plane.visible ? plane.color : '#666',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                  title={plane.visible ? 'Hide' : 'Show'}
                >
                  {plane.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
                <button
                  onClick={() => removePlane(plane.id)}
                  style={{
                    width: 22,
                    height: 22,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: 'none',
                    background: 'none',
                    color: '#888',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                  title="Remove"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>

            {/* Position slider */}
            <div style={{ marginBottom: 4 }}>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={plane.position}
                onChange={(e) => updatePlane(plane.id, { position: parseFloat(e.target.value) })}
                style={{
                  width: '100%',
                  height: 4,
                  accentColor: plane.color,
                }}
              />
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 9,
                fontFamily: 'var(--font-mono, monospace)',
                color: 'var(--text-tertiary, #666)',
              }}>
                <span>{getWorldPos()}</span>
                <span>{(plane.position * 100).toFixed(0)}%</span>
              </div>
            </div>

            {/* Slice preview */}
            {plane.visible && (
              <SlicePlanePreview
                meshData={meshData}
                activeField={activeField}
                currentStepIndex={currentStepIndex}
                colormap={colormap}
                plane={plane}
              />
            )}

            {/* Field stats on slice */}
            {plane.visible && (
              <div style={{
                marginTop: 4,
                fontSize: 9,
                fontFamily: 'var(--font-mono, monospace)',
                color: 'var(--text-tertiary, #888)',
                display: 'flex',
                justifyContent: 'space-between',
              }}>
                <span>field min: {stats.min.toExponential(2)}</span>
                <span>max: {stats.max.toExponential(2)}</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default SlicePlane;
