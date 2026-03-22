'use client';

import React, { useCallback, useMemo, useRef, useEffect } from 'react';
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import type { MeshData, ColormapName } from './index';
import { applyColormap, fieldMinMax } from './index';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface IsosurfaceConfig {
  id: string;
  isovalue: number; // actual field value
  normalizedValue: number; // 0-1 for slider
  visible: boolean;
  color: string;
  opacity: number;
}

interface IsosurfaceRendererProps {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  colormap: ColormapName;
  isosurfaces: IsosurfaceConfig[];
  onIsosurfacesChange: (isosurfaces: IsosurfaceConfig[]) => void;
}

// ---------------------------------------------------------------------------
// Marching tetrahedra / contour extraction
// ---------------------------------------------------------------------------

interface ContourResult {
  vertices: number[][]; // each is [x, y, z]
  values: number[];
}

/**
 * Extract isosurface contour points from the mesh via linear interpolation
 * along mesh edges. For each cell edge where the field value crosses the
 * isovalue, we interpolate the vertex position.
 */
function extractIsosurface(
  meshData: MeshData,
  fieldData: number[],
  isovalue: number
): ContourResult {
  const verts = meshData.vertices;
  const cells = meshData.cells;
  const result: ContourResult = { vertices: [], values: [] };

  const edgeSet = new Set<string>();

  let ptr = 0;
  while (ptr < cells.length) {
    const nVerts = cells[ptr];
    const cellVerts: number[] = [];
    for (let i = 1; i <= nVerts; i++) {
      cellVerts.push(cells[ptr + i]);
    }

    // Check all edges of this cell
    for (let i = 0; i < cellVerts.length; i++) {
      for (let j = i + 1; j < cellVerts.length; j++) {
        const vi = cellVerts[i];
        const vj = cellVerts[j];

        if (vi >= fieldData.length || vj >= fieldData.length) continue;

        const fi = fieldData[vi];
        const fj = fieldData[vj];

        // Check if isovalue crosses this edge
        if ((fi <= isovalue && fj >= isovalue) || (fi >= isovalue && fj <= isovalue)) {
          const edgeKey = `${Math.min(vi, vj)}-${Math.max(vi, vj)}`;
          if (edgeSet.has(edgeKey)) continue;
          edgeSet.add(edgeKey);

          // Interpolation parameter
          const denom = fj - fi;
          const t = Math.abs(denom) < 1e-12 ? 0.5 : (isovalue - fi) / denom;
          const tc = Math.max(0, Math.min(1, t));

          const px = verts[vi * 3] * (1 - tc) + verts[vj * 3] * tc;
          const py = verts[vi * 3 + 1] * (1 - tc) + verts[vj * 3 + 1] * tc;
          const pz = verts[vi * 3 + 2] * (1 - tc) + verts[vj * 3 + 2] * tc;

          result.vertices.push([px, py, pz]);
          result.values.push(isovalue);
        }
      }
    }

    ptr += nVerts + 1;
  }

  return result;
}

let nextIsoId = 1;

// ---------------------------------------------------------------------------
// Isosurface preview canvas
// ---------------------------------------------------------------------------

function IsosurfacePreview({
  meshData,
  activeField,
  currentStepIndex,
  colormap,
  iso,
}: {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  colormap: ColormapName;
  iso: IsosurfaceConfig;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !iso.visible) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#1a1a22';
    ctx.fillRect(0, 0, w, h);

    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps) return;
    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return;

    const contour = extractIsosurface(meshData, fieldData, iso.isovalue);
    if (contour.vertices.length === 0) {
      ctx.fillStyle = '#666';
      ctx.font = '10px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('No contour at this value', w / 2, h / 2);
      return;
    }

    // Find 2D bounds for projection (XZ projection)
    let minX = Infinity, maxX = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (const v of contour.vertices) {
      if (v[0] < minX) minX = v[0];
      if (v[0] > maxX) maxX = v[0];
      if (v[2] < minZ) minZ = v[2];
      if (v[2] > maxZ) maxZ = v[2];
    }
    const rx = maxX - minX || 1;
    const rz = maxZ - minZ || 1;

    // Draw points
    const [cr, cg, cb] = applyColormap(iso.normalizedValue, colormap);
    ctx.fillStyle = `rgba(${Math.round(cr * 255)},${Math.round(cg * 255)},${Math.round(cb * 255)},${iso.opacity})`;

    for (const v of contour.vertices) {
      const px = ((v[0] - minX) / rx) * (w - 8) + 4;
      const py = h - (((v[2] - minZ) / rz) * (h - 8) + 4);
      ctx.beginPath();
      ctx.arc(px, py, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Label
    ctx.fillStyle = '#888';
    ctx.font = '9px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${contour.vertices.length} pts`, 3, h - 3);
  }, [meshData, activeField, currentStepIndex, colormap, iso]);

  return (
    <canvas
      ref={canvasRef}
      width={160}
      height={80}
      style={{
        width: '100%',
        height: 80,
        borderRadius: 4,
        border: `1px solid ${iso.visible ? iso.color + '60' : '#333'}`,
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// IsosurfaceRenderer Panel
// ---------------------------------------------------------------------------

export function IsosurfaceRenderer({
  meshData,
  activeField,
  currentStepIndex,
  colormap,
  isosurfaces,
  onIsosurfacesChange,
}: IsosurfaceRendererProps) {
  const { min: fieldMin, max: fieldMax } = useMemo(() => {
    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps) return { min: 0, max: 1 };
    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return { min: 0, max: 1 };
    return fieldMinMax(fieldData);
  }, [meshData, activeField, currentStepIndex]);

  const fieldRange = fieldMax - fieldMin || 1;

  const addIsosurface = useCallback(() => {
    const normalizedValue = 0.5;
    const isovalue = fieldMin + normalizedValue * fieldRange;
    const colors = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6'];
    const newIso: IsosurfaceConfig = {
      id: `iso-${nextIsoId++}`,
      isovalue,
      normalizedValue,
      visible: true,
      color: colors[isosurfaces.length % colors.length],
      opacity: 0.7,
    };
    onIsosurfacesChange([...isosurfaces, newIso]);
  }, [isosurfaces, onIsosurfacesChange, fieldMin, fieldRange]);

  const removeIsosurface = useCallback((id: string) => {
    onIsosurfacesChange(isosurfaces.filter((iso) => iso.id !== id));
  }, [isosurfaces, onIsosurfacesChange]);

  const updateIsosurface = useCallback((id: string, updates: Partial<IsosurfaceConfig>) => {
    onIsosurfacesChange(
      isosurfaces.map((iso) => (iso.id === id ? { ...iso, ...updates } : iso))
    );
  }, [isosurfaces, onIsosurfacesChange]);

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
          Isosurfaces
        </span>
        <button
          onClick={addIsosurface}
          style={{
            width: 24,
            height: 24,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid var(--border-subtle, #333)',
            borderRadius: 5,
            background: 'var(--bg-surface, #1a1a22)',
            color: 'var(--text-secondary, #a1a1aa)',
            cursor: 'pointer',
          }}
          title="Add isosurface"
        >
          <Plus size={14} />
        </button>
      </div>

      {/* Field range info */}
      <div style={{
        fontSize: 9,
        fontFamily: 'var(--font-mono, monospace)',
        color: 'var(--text-tertiary, #666)',
        marginBottom: 8,
        display: 'flex',
        justifyContent: 'space-between',
      }}>
        <span>{activeField}: [{fieldMin.toExponential(2)}, {fieldMax.toExponential(2)}]</span>
      </div>

      {isosurfaces.length === 0 && (
        <p style={{ fontSize: 11, color: 'var(--text-tertiary, #666)', textAlign: 'center', padding: 10 }}>
          Click + to add an isosurface
        </p>
      )}

      {isosurfaces.map((iso) => (
        <div
          key={iso.id}
          style={{
            padding: 8,
            marginBottom: 6,
            borderRadius: 6,
            border: `1px solid ${iso.visible ? iso.color + '40' : '#333'}`,
            background: iso.visible ? `${iso.color}08` : 'transparent',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <span style={{
              fontSize: 11,
              fontWeight: 600,
              fontFamily: 'var(--font-mono, monospace)',
              color: iso.color,
            }}>
              {iso.isovalue.toExponential(3)}
            </span>
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                onClick={() => updateIsosurface(iso.id, { visible: !iso.visible })}
                style={{
                  width: 22,
                  height: 22,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: 'none',
                  background: 'none',
                  color: iso.visible ? iso.color : '#666',
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                {iso.visible ? <Eye size={14} /> : <EyeOff size={14} />}
              </button>
              <button
                onClick={() => removeIsosurface(iso.id)}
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
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>

          {/* Isovalue slider */}
          <div style={{ marginBottom: 4 }}>
            <label style={{ fontSize: 9, color: 'var(--text-tertiary, #888)', display: 'block', marginBottom: 2 }}>
              Isovalue
            </label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.005}
              value={iso.normalizedValue}
              onChange={(e) => {
                const nv = parseFloat(e.target.value);
                updateIsosurface(iso.id, {
                  normalizedValue: nv,
                  isovalue: fieldMin + nv * fieldRange,
                });
              }}
              style={{ width: '100%', height: 4, accentColor: iso.color }}
            />
          </div>

          {/* Opacity slider */}
          <div style={{ marginBottom: 6 }}>
            <label style={{ fontSize: 9, color: 'var(--text-tertiary, #888)', display: 'block', marginBottom: 2 }}>
              Opacity: {(iso.opacity * 100).toFixed(0)}%
            </label>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={iso.opacity}
              onChange={(e) => updateIsosurface(iso.id, { opacity: parseFloat(e.target.value) })}
              style={{ width: '100%', height: 4, accentColor: iso.color }}
            />
          </div>

          {/* Isosurface preview */}
          {iso.visible && (
            <IsosurfacePreview
              meshData={meshData}
              activeField={activeField}
              currentStepIndex={currentStepIndex}
              colormap={colormap}
              iso={iso}
            />
          )}
        </div>
      ))}
    </div>
  );
}

export default IsosurfaceRenderer;
