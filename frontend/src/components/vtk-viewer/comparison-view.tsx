'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Link, Unlink } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import type { MeshData, ColormapName } from './index';
import { applyColormap, fieldMinMax, colormapGradientCSS } from './index';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ComparisonViewProps {
  simulationIdA: string;
  simulationIdB: string;
  activeField: string;
  currentStepIndex: number;
  colormap: ColormapName;
  onClose: () => void;
}

interface ViewportState {
  rotX: number;
  rotY: number;
  panX: number;
  panY: number;
  zoom: number;
}

// ---------------------------------------------------------------------------
// Mini 3D viewport using canvas 2D (simplified projection)
// ---------------------------------------------------------------------------

function MiniViewport({
  meshData,
  activeField,
  currentStepIndex,
  colormap,
  viewState,
  onViewStateChange,
  label,
  isDifference,
}: {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  colormap: ColormapName;
  viewState: ViewportState;
  onViewStateChange: (state: ViewportState) => void;
  label: string;
  isDifference?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isDragging = useRef(false);
  const lastMouse = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0d0d12';
    ctx.fillRect(0, 0, w, h);

    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps) return;
    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return;

    const { min, max } = fieldMinMax(fieldData);
    const range = max - min || 1;
    const nVerts = Math.floor(meshData.vertices.length / 3);

    // Compute bounding box
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < nVerts; i++) {
      const x = meshData.vertices[i * 3], y = meshData.vertices[i * 3 + 1], z = meshData.vertices[i * 3 + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }

    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const cz = (minZ + maxZ) / 2;

    const cosX = Math.cos(viewState.rotX), sinX = Math.sin(viewState.rotX);
    const cosY = Math.cos(viewState.rotY), sinY = Math.sin(viewState.rotY);

    // Project and draw vertices
    const projected: { px: number; py: number; depth: number; t: number }[] = [];

    for (let i = 0; i < nVerts; i++) {
      if (i >= fieldData.length) continue;

      let x = meshData.vertices[i * 3] - cx;
      let y = meshData.vertices[i * 3 + 1] - cy;
      let z = meshData.vertices[i * 3 + 2] - cz;

      // Rotate Y
      const x1 = x * cosY + z * sinY;
      const z1 = -x * sinY + z * cosY;
      // Rotate X
      const y1 = y * cosX - z1 * sinX;
      const z2 = y * sinX + z1 * cosX;

      const scale = viewState.zoom / (viewState.zoom + z2);
      const px = w / 2 + x1 * scale * (w / 4) + viewState.panX;
      const py = h / 2 - y1 * scale * (h / 4) + viewState.panY;

      const t = (fieldData[i] - min) / range;
      projected.push({ px, py, depth: z2, t });
    }

    // Sort by depth (back-to-front)
    projected.sort((a, b) => b.depth - a.depth);

    // Draw
    for (const p of projected) {
      const effectiveCmap = isDifference ? 'Coolwarm' : colormap;
      const [r, g, b] = applyColormap(p.t, effectiveCmap);
      ctx.fillStyle = `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
      ctx.beginPath();
      ctx.arc(p.px, p.py, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Label
    ctx.fillStyle = '#aaa';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(label, 8, 16);

    // Stats
    ctx.fillStyle = '#666';
    ctx.font = '9px monospace';
    ctx.fillText(`min: ${min.toExponential(2)}`, 8, h - 18);
    ctx.fillText(`max: ${max.toExponential(2)}`, 8, h - 6);
  }, [meshData, activeField, currentStepIndex, colormap, viewState, label, isDifference]);

  // Mouse interaction
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleMouseDown = (e: MouseEvent) => {
      isDragging.current = true;
      lastMouse.current = { x: e.clientX, y: e.clientY };
    };
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging.current) return;
      const dx = e.clientX - lastMouse.current.x;
      const dy = e.clientY - lastMouse.current.y;
      lastMouse.current = { x: e.clientX, y: e.clientY };

      if (e.buttons === 1) {
        onViewStateChange({
          ...viewState,
          rotY: viewState.rotY + dx * 0.005,
          rotX: viewState.rotX + dy * 0.005,
        });
      } else if (e.buttons === 2 || e.buttons === 4) {
        onViewStateChange({
          ...viewState,
          panX: viewState.panX + dx,
          panY: viewState.panY + dy,
        });
      }
    };
    const handleMouseUp = () => { isDragging.current = false; };
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1.1 : 0.9;
      onViewStateChange({ ...viewState, zoom: viewState.zoom * factor });
    };
    const handleContext = (e: MouseEvent) => { e.preventDefault(); };

    canvas.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('contextmenu', handleContext);

    return () => {
      canvas.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('contextmenu', handleContext);
    };
  }, [viewState, onViewStateChange]);

  return (
    <canvas
      ref={canvasRef}
      width={400}
      height={350}
      style={{
        width: '100%',
        height: '100%',
        display: 'block',
        borderRadius: 6,
        border: '1px solid var(--border-subtle, #333)',
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// ComparisonView
// ---------------------------------------------------------------------------

export function ComparisonView({
  simulationIdA,
  simulationIdB,
  activeField,
  currentStepIndex,
  colormap,
  onClose,
}: ComparisonViewProps) {
  const [meshDataA, setMeshDataA] = useState<MeshData | null>(null);
  const [meshDataB, setMeshDataB] = useState<MeshData | null>(null);
  const [loading, setLoading] = useState(true);
  const [linkedCamera, setLinkedCamera] = useState(true);
  const [showDifference, setShowDifference] = useState(false);

  const [viewStateA, setViewStateA] = useState<ViewportState>({
    rotX: -0.5, rotY: 0.6, panX: 0, panY: 0, zoom: 3,
  });
  const [viewStateB, setViewStateBInternal] = useState<ViewportState>({
    rotX: -0.5, rotY: 0.6, panX: 0, panY: 0, zoom: 3,
  });

  const setViewStateB = useCallback((state: ViewportState) => {
    setViewStateBInternal(state);
  }, []);

  // Synchronized camera
  const handleViewStateAChange = useCallback((state: ViewportState) => {
    setViewStateA(state);
    if (linkedCamera) setViewStateBInternal(state);
  }, [linkedCamera]);

  const handleViewStateBChange = useCallback((state: ViewportState) => {
    setViewStateBInternal(state);
    if (linkedCamera) setViewStateA(state);
  }, [linkedCamera]);

  // Load meshes
  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    Promise.all([
      apiClient.getSimulationMesh(simulationIdA),
      apiClient.getSimulationMesh(simulationIdB),
    ])
      .then(([dataA, dataB]) => {
        if (cancelled) return;
        setMeshDataA(dataA as MeshData);
        setMeshDataB(dataB as MeshData);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [simulationIdA, simulationIdB]);

  // Compute difference mesh (A - B)
  const diffMeshData = useMemo((): MeshData | null => {
    if (!meshDataA || !meshDataB || !showDifference) return null;

    // Use mesh A's geometry
    const diff: MeshData = {
      vertices: meshDataA.vertices,
      cells: meshDataA.cells,
      time_steps: meshDataA.time_steps,
      fields: {},
    };

    // Compute field differences
    const fieldStepsA = meshDataA.fields[activeField];
    const fieldStepsB = meshDataB.fields[activeField];
    if (!fieldStepsA || !fieldStepsB) return null;

    const diffSteps: number[][] = [];
    const maxSteps = Math.min(fieldStepsA.length, fieldStepsB.length);
    for (let si = 0; si < maxSteps; si++) {
      const dataA = fieldStepsA[si];
      const dataB = fieldStepsB[si];
      const maxLen = Math.min(dataA.length, dataB.length);
      const diffData: number[] = [];
      for (let i = 0; i < maxLen; i++) {
        diffData.push(dataA[i] - dataB[i]);
      }
      diffSteps.push(diffData);
    }
    diff.fields[activeField] = diffSteps;

    return diff;
  }, [meshDataA, meshDataB, activeField, showDifference]);

  if (loading) {
    return (
      <div className="absolute inset-0 flex items-center justify-center" style={{ background: 'var(--bg-base, #0d0d12)', zIndex: 30 }}>
        <div className="flex flex-col items-center gap-2">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-t-transparent"
            style={{ borderColor: 'var(--accent-primary)', borderTopColor: 'transparent' }} />
          <span style={{ fontSize: 12, color: 'var(--text-secondary, #a1a1aa)' }}>Loading comparison...</span>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        background: 'var(--bg-base, #0d0d12)',
        zIndex: 30,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Header */}
      <div style={{
        height: 40,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 12px',
        borderBottom: '1px solid var(--border-subtle, #333)',
        background: 'var(--bg-elevated, rgba(20,20,24,0.95))',
      }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary, #e8e8ec)' }}>
          Comparison View
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {/* Linked camera toggle */}
          <button
            onClick={() => setLinkedCamera((l) => !l)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              padding: '4px 10px',
              fontSize: 11,
              border: linkedCamera ? '1px solid var(--accent-primary, #3b82f6)' : '1px solid var(--border-subtle, #333)',
              borderRadius: 5,
              background: linkedCamera ? 'var(--accent-subtle, rgba(59,130,246,0.15))' : 'var(--bg-surface, #1a1a22)',
              color: linkedCamera ? 'var(--accent-primary, #3b82f6)' : 'var(--text-secondary, #a1a1aa)',
              cursor: 'pointer',
            }}
          >
            {linkedCamera ? <Link size={12} /> : <Unlink size={12} />}
            {linkedCamera ? 'Camera Linked' : 'Camera Unlinked'}
          </button>

          {/* Difference toggle */}
          <button
            onClick={() => setShowDifference((d) => !d)}
            style={{
              padding: '4px 10px',
              fontSize: 11,
              border: showDifference ? '1px solid #f39c12' : '1px solid var(--border-subtle, #333)',
              borderRadius: 5,
              background: showDifference ? 'rgba(243,156,18,0.15)' : 'var(--bg-surface, #1a1a22)',
              color: showDifference ? '#f39c12' : 'var(--text-secondary, #a1a1aa)',
              cursor: 'pointer',
            }}
          >
            Show Difference (A - B)
          </button>

          {/* Close */}
          <button
            onClick={onClose}
            style={{
              width: 28,
              height: 28,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '1px solid var(--border-subtle, #333)',
              borderRadius: 6,
              background: 'var(--bg-surface, #1a1a22)',
              color: 'var(--text-secondary, #a1a1aa)',
              cursor: 'pointer',
            }}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Viewports */}
      <div style={{ flex: 1, display: 'flex', gap: 2, padding: 4, minHeight: 0 }}>
        {/* Viewport A */}
        <div style={{ flex: 1, position: 'relative', minWidth: 0 }}>
          {meshDataA && (
            <MiniViewport
              meshData={meshDataA}
              activeField={activeField}
              currentStepIndex={currentStepIndex}
              colormap={colormap}
              viewState={viewStateA}
              onViewStateChange={handleViewStateAChange}
              label={`A: ${simulationIdA}`}
            />
          )}
        </div>

        {/* Viewport B or Difference */}
        <div style={{ flex: 1, position: 'relative', minWidth: 0 }}>
          {showDifference && diffMeshData ? (
            <MiniViewport
              meshData={diffMeshData}
              activeField={activeField}
              currentStepIndex={currentStepIndex}
              colormap="Coolwarm"
              viewState={viewStateB}
              onViewStateChange={handleViewStateBChange}
              label="Difference (A - B)"
              isDifference
            />
          ) : meshDataB ? (
            <MiniViewport
              meshData={meshDataB}
              activeField={activeField}
              currentStepIndex={currentStepIndex}
              colormap={colormap}
              viewState={viewStateB}
              onViewStateChange={handleViewStateBChange}
              label={`B: ${simulationIdB}`}
            />
          ) : null}
        </div>
      </div>

      {/* Timeline scrubber */}
      <div style={{
        height: 32,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '0 16px',
        borderTop: '1px solid var(--border-subtle, #333)',
        background: 'var(--bg-elevated, rgba(20,20,24,0.95))',
      }}>
        <span style={{ fontSize: 9, fontFamily: 'var(--font-mono, monospace)', color: 'var(--text-tertiary, #666)', minWidth: 40 }}>
          Step {currentStepIndex}
        </span>
        <div style={{ flex: 1, height: 4, background: 'var(--border-subtle, #333)', borderRadius: 2, position: 'relative' }}>
          <div style={{
            position: 'absolute',
            left: 0,
            top: 0,
            height: '100%',
            width: `${meshDataA ? (currentStepIndex / Math.max(1, (meshDataA.time_steps?.length ?? 1) - 1)) * 100 : 0}%`,
            background: 'var(--accent-primary, #3b82f6)',
            borderRadius: 2,
          }} />
        </div>
        <span style={{ fontSize: 9, fontFamily: 'var(--font-mono, monospace)', color: 'var(--text-tertiary, #666)' }}>
          {activeField.replace(/_/g, ' ')}
        </span>
      </div>
    </div>
  );
}

export default ComparisonView;
