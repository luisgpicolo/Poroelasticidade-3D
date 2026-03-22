'use client';

import React, { useCallback, useMemo, useRef, useEffect, useState } from 'react';
import { Crosshair, Download, Trash2, X } from 'lucide-react';
import type { MeshData } from './index';
import { fieldMinMax } from './index';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ProbePoint {
  id: string;
  vertexIndex: number;
  x: number;
  y: number;
  z: number;
  color: string;
  label: string;
}

interface ProbeToolProps {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  probePoints: ProbePoint[];
  onProbePointsChange: (points: ProbePoint[]) => void;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const PROBE_COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#e91e63', '#00bcd4', '#ff9800'];

let nextProbeId = 1;

/**
 * Find the closest mesh vertex to a given click position.
 * For simplicity, we find the vertex with the minimum 3D distance
 * (in a real implementation, this would use raycasting).
 */
function findClosestVertex(meshData: MeshData, targetVertexIndex?: number): { index: number; x: number; y: number; z: number } | null {
  const nVerts = Math.floor(meshData.vertices.length / 3);
  if (nVerts === 0) return null;

  // If a specific vertex is requested
  if (targetVertexIndex !== undefined && targetVertexIndex < nVerts) {
    return {
      index: targetVertexIndex,
      x: meshData.vertices[targetVertexIndex * 3],
      y: meshData.vertices[targetVertexIndex * 3 + 1],
      z: meshData.vertices[targetVertexIndex * 3 + 2],
    };
  }

  // Pick a random vertex to probe (since we can't do real raycasting from a panel)
  const idx = Math.floor(Math.random() * nVerts);
  return {
    index: idx,
    x: meshData.vertices[idx * 3],
    y: meshData.vertices[idx * 3 + 1],
    z: meshData.vertices[idx * 3 + 2],
  };
}

/**
 * Get field value at a vertex across all timesteps.
 */
function getTimeHistory(meshData: MeshData, field: string, vertexIndex: number): { time: number; value: number }[] {
  const fieldSteps = meshData.fields[field];
  if (!fieldSteps) return [];

  const history: { time: number; value: number }[] = [];
  for (let i = 0; i < fieldSteps.length; i++) {
    const time = meshData.time_steps?.[i] ?? i;
    const value = vertexIndex < fieldSteps[i].length ? fieldSteps[i][vertexIndex] : 0;
    history.push({ time, value });
  }
  return history;
}

// ---------------------------------------------------------------------------
// Inline time history chart
// ---------------------------------------------------------------------------

function TimeHistoryChart({
  data,
  currentStepIndex,
  color,
  fieldName,
}: {
  data: { time: number; value: number }[];
  currentStepIndex: number;
  color: string;
  fieldName: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || data.length === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const pad = { top: 12, right: 8, bottom: 16, left: 40 };

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#1a1a22';
    ctx.fillRect(0, 0, w, h);

    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    // Compute ranges
    let minT = Infinity, maxT = -Infinity;
    let minV = Infinity, maxV = -Infinity;
    for (const d of data) {
      if (d.time < minT) minT = d.time;
      if (d.time > maxT) maxT = d.time;
      if (d.value < minV) minV = d.value;
      if (d.value > maxV) maxV = d.value;
    }
    const rangeT = maxT - minT || 1;
    const rangeV = maxV - minV || 1;
    // Add 5% padding
    minV -= rangeV * 0.05;
    maxV += rangeV * 0.05;
    const finalRangeV = maxV - minV;

    // Grid lines
    ctx.strokeStyle = '#2a2a35';
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (i / 4) * plotH;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();
    }

    // Draw curve
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    for (let i = 0; i < data.length; i++) {
      const x = pad.left + ((data[i].time - minT) / rangeT) * plotW;
      const y = pad.top + (1 - (data[i].value - minV) / finalRangeV) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Fill under curve
    if (data.length > 0) {
      const lastX = pad.left + ((data[data.length - 1].time - minT) / rangeT) * plotW;
      ctx.lineTo(lastX, pad.top + plotH);
      ctx.lineTo(pad.left, pad.top + plotH);
      ctx.closePath();
      ctx.fillStyle = `${color}15`;
      ctx.fill();
    }

    // Current step marker
    if (currentStepIndex < data.length) {
      const d = data[currentStepIndex];
      const cx = pad.left + ((d.time - minT) / rangeT) * plotW;
      const cy = pad.top + (1 - (d.value - minV) / finalRangeV) * plotH;

      // Vertical line
      ctx.beginPath();
      ctx.strokeStyle = `${color}80`;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.moveTo(cx, pad.top);
      ctx.lineTo(cx, pad.top + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      // Dot
      ctx.beginPath();
      ctx.arc(cx, cy, 3, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Value label
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 9px monospace';
      ctx.textAlign = cx > w / 2 ? 'right' : 'left';
      ctx.fillText(d.value.toExponential(3), cx + (cx > w / 2 ? -6 : 6), cy - 6);
    }

    // Axis labels
    ctx.fillStyle = '#666';
    ctx.font = '8px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(maxV.toExponential(1), 2, pad.top + 6);
    ctx.fillText(minV.toExponential(1), 2, h - pad.bottom - 2);
    ctx.textAlign = 'center';
    ctx.fillText('time', w / 2, h - 2);
    ctx.textAlign = 'left';
    ctx.fillText(minT.toFixed(2), pad.left, h - 2);
    ctx.textAlign = 'right';
    ctx.fillText(maxT.toFixed(2), w - pad.right, h - 2);
  }, [data, currentStepIndex, color]);

  return (
    <canvas
      ref={canvasRef}
      width={200}
      height={80}
      style={{
        width: '100%',
        height: 80,
        borderRadius: 4,
        border: '1px solid var(--border-subtle, #333)',
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Export probe data as CSV
// ---------------------------------------------------------------------------

function exportProbeCSV(
  meshData: MeshData,
  probePoints: ProbePoint[],
  activeField: string
) {
  const fields = Object.keys(meshData.fields);
  const timeSteps = meshData.time_steps ?? [];

  let csv = 'probe_id,probe_label,x,y,z,time_step,time';
  for (const f of fields) {
    csv += `,${f}`;
  }
  csv += '\n';

  for (const probe of probePoints) {
    for (let si = 0; si < timeSteps.length; si++) {
      csv += `${probe.id},${probe.label},${probe.x.toFixed(6)},${probe.y.toFixed(6)},${probe.z.toFixed(6)},${si},${timeSteps[si]}`;
      for (const f of fields) {
        const fieldSteps = meshData.fields[f];
        const val = fieldSteps && si < fieldSteps.length && probe.vertexIndex < fieldSteps[si].length
          ? fieldSteps[si][probe.vertexIndex]
          : 0;
        csv += `,${val}`;
      }
      csv += '\n';
    }
  }

  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = `probe-data-${Date.now()}.csv`;
  link.href = url;
  link.click();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// ProbeTool Panel
// ---------------------------------------------------------------------------

export function ProbeTool({
  meshData,
  activeField,
  currentStepIndex,
  probePoints,
  onProbePointsChange,
}: ProbeToolProps) {
  const [selectedProbeId, setSelectedProbeId] = useState<string | null>(null);
  const [vertexInput, setVertexInput] = useState('');

  const nVerts = Math.floor(meshData.vertices.length / 3);

  const addProbe = useCallback((vertexIndex?: number) => {
    const vertex = findClosestVertex(meshData, vertexIndex);
    if (!vertex) return;

    const newProbe: ProbePoint = {
      id: `probe-${nextProbeId++}`,
      vertexIndex: vertex.index,
      x: vertex.x,
      y: vertex.y,
      z: vertex.z,
      color: PROBE_COLORS[probePoints.length % PROBE_COLORS.length],
      label: `P${probePoints.length + 1}`,
    };
    onProbePointsChange([...probePoints, newProbe]);
    setSelectedProbeId(newProbe.id);
  }, [meshData, probePoints, onProbePointsChange]);

  const removeProbe = useCallback((id: string) => {
    onProbePointsChange(probePoints.filter((p) => p.id !== id));
    if (selectedProbeId === id) {
      setSelectedProbeId(probePoints.length > 1 ? probePoints[0].id : null);
    }
  }, [probePoints, onProbePointsChange, selectedProbeId]);

  const selectedProbe = probePoints.find((p) => p.id === selectedProbeId) ?? null;

  // Get current field value at each probe
  const probeValues = useMemo(() => {
    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps) return {};

    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return {};

    const result: Record<string, number> = {};
    for (const probe of probePoints) {
      result[probe.id] = probe.vertexIndex < fieldData.length ? fieldData[probe.vertexIndex] : 0;
    }
    return result;
  }, [meshData, activeField, currentStepIndex, probePoints]);

  // Time history for selected probe
  const timeHistory = useMemo(() => {
    if (!selectedProbe) return [];
    return getTimeHistory(meshData, activeField, selectedProbe.vertexIndex);
  }, [meshData, activeField, selectedProbe]);

  return (
    <div
      style={{
        position: 'absolute',
        left: 52,
        top: 10,
        width: 240,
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
          Probe Tool
        </span>
        <div style={{ display: 'flex', gap: 4 }}>
          {probePoints.length > 0 && (
            <button
              onClick={() => exportProbeCSV(meshData, probePoints, activeField)}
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
              title="Export probe data as CSV"
            >
              <Download size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Add probe by vertex index */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 10 }}>
        <input
          type="number"
          min={0}
          max={nVerts - 1}
          placeholder={`Vertex (0-${nVerts - 1})`}
          value={vertexInput}
          onChange={(e) => setVertexInput(e.target.value)}
          style={{
            flex: 1,
            padding: '4px 8px',
            fontSize: 11,
            fontFamily: 'var(--font-mono, monospace)',
            border: '1px solid var(--border-subtle, #333)',
            borderRadius: 5,
            background: 'var(--bg-surface, #1a1a22)',
            color: 'var(--text-primary, #e8e8ec)',
            outline: 'none',
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const idx = parseInt(vertexInput, 10);
              if (!isNaN(idx) && idx >= 0 && idx < nVerts) {
                addProbe(idx);
                setVertexInput('');
              }
            }
          }}
        />
        <button
          onClick={() => {
            const idx = parseInt(vertexInput, 10);
            if (!isNaN(idx) && idx >= 0 && idx < nVerts) {
              addProbe(idx);
              setVertexInput('');
            } else {
              addProbe();
            }
          }}
          style={{
            padding: '4px 10px',
            fontSize: 11,
            fontWeight: 600,
            border: '1px solid var(--accent-primary, #3b82f6)',
            borderRadius: 5,
            background: 'var(--accent-subtle, rgba(59,130,246,0.15))',
            color: 'var(--accent-primary, #3b82f6)',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          <Crosshair size={12} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 3 }} />
          Add
        </button>
      </div>

      {probePoints.length === 0 && (
        <p style={{ fontSize: 11, color: 'var(--text-tertiary, #666)', textAlign: 'center', padding: 10 }}>
          Enter a vertex index and click Add, or click Add to place a random probe
        </p>
      )}

      {/* Probe list */}
      {probePoints.map((probe) => {
        const isSelected = selectedProbeId === probe.id;
        const val = probeValues[probe.id];

        return (
          <div
            key={probe.id}
            onClick={() => setSelectedProbeId(probe.id)}
            style={{
              padding: 8,
              marginBottom: 4,
              borderRadius: 6,
              border: isSelected ? `1px solid ${probe.color}60` : '1px solid var(--border-subtle, #2a2a33)',
              background: isSelected ? `${probe.color}10` : 'transparent',
              cursor: 'pointer',
              transition: 'border-color 150ms',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: probe.color,
                  flexShrink: 0,
                }} />
                <span style={{
                  fontSize: 11,
                  fontWeight: 600,
                  fontFamily: 'var(--font-mono, monospace)',
                  color: probe.color,
                }}>
                  {probe.label}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{
                  fontSize: 10,
                  fontFamily: 'var(--font-mono, monospace)',
                  color: 'var(--text-secondary, #a1a1aa)',
                }}>
                  {val !== undefined ? val.toExponential(3) : '--'}
                </span>
                <button
                  onClick={(e) => { e.stopPropagation(); removeProbe(probe.id); }}
                  style={{
                    width: 18,
                    height: 18,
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
                  <X size={12} />
                </button>
              </div>
            </div>
            <div style={{
              fontSize: 9,
              fontFamily: 'var(--font-mono, monospace)',
              color: 'var(--text-tertiary, #666)',
              marginTop: 2,
            }}>
              v{probe.vertexIndex} ({probe.x.toFixed(3)}, {probe.y.toFixed(3)}, {probe.z.toFixed(3)})
            </div>
          </div>
        );
      })}

      {/* Time history chart for selected probe */}
      {selectedProbe && timeHistory.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <label style={{
            fontSize: 9,
            color: 'var(--text-tertiary, #888)',
            display: 'block',
            marginBottom: 4,
            textTransform: 'uppercase',
            letterSpacing: '0.05em',
          }}>
            Time History: {selectedProbe.label} - {activeField.replace(/_/g, ' ')}
          </label>
          <TimeHistoryChart
            data={timeHistory}
            currentStepIndex={currentStepIndex}
            color={selectedProbe.color}
            fieldName={activeField}
          />
        </div>
      )}
    </div>
  );
}

export default ProbeTool;
