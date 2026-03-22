'use client';

import React, { useMemo, useRef, useEffect } from 'react';
import type { MeshData } from './index';
import { applyColormap, fieldMinMax, type ColormapName } from './index';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type VolumePreset = 'pressure' | 'displacement' | 'stress' | 'custom';
export type VolumeQuality = 'low' | 'medium' | 'high';

export interface VolumeRenderConfig {
  enabled: boolean;
  preset: VolumePreset;
  opacity: number;
  quality: VolumeQuality;
}

interface VolumeRenderProps {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  config: VolumeRenderConfig;
  onConfigChange: (config: VolumeRenderConfig) => void;
}

// ---------------------------------------------------------------------------
// Transfer function presets
// ---------------------------------------------------------------------------

interface TransferFunction {
  label: string;
  /** opacity as a function of normalized value 0-1 */
  opacityFn: (t: number) => number;
  /** colormap override (null = use global colormap) */
  colormap: ColormapName | null;
  description: string;
}

const PRESETS: Record<VolumePreset, TransferFunction> = {
  pressure: {
    label: 'Pressure',
    opacityFn: (t) => {
      // Show high and low pressure regions, hide mid-range
      if (t < 0.15 || t > 0.85) return 0.8;
      if (t < 0.3 || t > 0.7) return 0.3;
      return 0.05;
    },
    colormap: 'Coolwarm',
    description: 'Highlights extreme pressure values (high/low)',
  },
  displacement: {
    label: 'Displacement',
    opacityFn: (t) => {
      // Linear ramp - more displacement = more opaque
      return t * 0.9;
    },
    colormap: 'Viridis',
    description: 'Linear ramp showing displacement magnitude',
  },
  stress: {
    label: 'Stress',
    opacityFn: (t) => {
      // Step function: show high stress regions
      if (t > 0.6) return 0.8;
      if (t > 0.4) return 0.2;
      return 0.02;
    },
    colormap: 'Plasma',
    description: 'Emphasizes high-stress concentration zones',
  },
  custom: {
    label: 'Custom',
    opacityFn: (t) => t * 0.5,
    colormap: null,
    description: 'Uniform linear opacity ramp',
  },
};

const QUALITY_SETTINGS: Record<VolumeQuality, { sampleCount: number; label: string }> = {
  low: { sampleCount: 32, label: 'Low (32 samples)' },
  medium: { sampleCount: 64, label: 'Medium (64 samples)' },
  high: { sampleCount: 128, label: 'High (128 samples)' },
};

// ---------------------------------------------------------------------------
// Volume visualization preview (2D projection using ray casting approximation)
// ---------------------------------------------------------------------------

function VolumePreviewCanvas({
  meshData,
  activeField,
  currentStepIndex,
  config,
}: {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  config: VolumeRenderConfig;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !config.enabled) return;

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

    // Simple volume approximation: project vertices onto 2D and accumulate opacity
    let minX = Infinity, maxX = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < nVerts; i++) {
      const x = meshData.vertices[i * 3];
      const z = meshData.vertices[i * 3 + 2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    const rx = maxX - minX || 1;
    const rz = maxZ - minZ || 1;

    const preset = PRESETS[config.preset];
    const cm: ColormapName = preset.colormap ?? 'Viridis';
    const qSamples = QUALITY_SETTINGS[config.quality].sampleCount;

    // Create image data for volume rendering
    const imgData = ctx.createImageData(w, h);
    const accum = new Float32Array(w * h * 4);

    // Accumulate contributions from each vertex
    const scale = Math.min(w / rx, h / rz) * 0.85;
    const offsetX = (w - rx * scale) / 2;
    const offsetZ = (h - rz * scale) / 2;

    // Sample a subset of vertices for performance
    const step = Math.max(1, Math.floor(nVerts / (qSamples * qSamples)));

    for (let i = 0; i < nVerts; i += step) {
      if (i >= fieldData.length) continue;

      const x = meshData.vertices[i * 3];
      const z = meshData.vertices[i * 3 + 2];
      const t = (fieldData[i] - min) / range;

      const px = Math.floor((x - minX) * scale / rx * (w - 1) * 0.85 + offsetX);
      const py = Math.floor((1 - (z - minZ) / rz) * (h - 1) * 0.85 + offsetZ);

      if (px < 0 || px >= w || py < 0 || py >= h) continue;

      const alpha = preset.opacityFn(t) * config.opacity;
      const [cr, cg, cb] = applyColormap(t, cm);

      // Spread influence to nearby pixels
      const radius = Math.max(1, Math.floor(scale * rx / nVerts * 2));
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dy = -radius; dy <= radius; dy++) {
          const nx = px + dx;
          const ny = py + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist > radius) continue;
          const falloff = 1 - dist / (radius + 1);
          const idx = (ny * w + nx) * 4;
          const a = alpha * falloff;
          accum[idx] += cr * a;
          accum[idx + 1] += cg * a;
          accum[idx + 2] += cb * a;
          accum[idx + 3] += a;
        }
      }
    }

    // Convert accumulation to pixels
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      const totalAlpha = Math.min(accum[idx + 3], 1);
      if (totalAlpha > 0.001) {
        imgData.data[idx] = Math.min(255, Math.round((accum[idx] / totalAlpha) * 255));
        imgData.data[idx + 1] = Math.min(255, Math.round((accum[idx + 1] / totalAlpha) * 255));
        imgData.data[idx + 2] = Math.min(255, Math.round((accum[idx + 2] / totalAlpha) * 255));
        imgData.data[idx + 3] = Math.round(totalAlpha * 255);
      } else {
        imgData.data[idx] = 13;
        imgData.data[idx + 1] = 13;
        imgData.data[idx + 2] = 18;
        imgData.data[idx + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }, [meshData, activeField, currentStepIndex, config]);

  return (
    <canvas
      ref={canvasRef}
      width={180}
      height={120}
      style={{
        width: '100%',
        height: 120,
        borderRadius: 4,
        border: '1px solid var(--border-subtle, #333)',
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Transfer function editor (small inline visualization)
// ---------------------------------------------------------------------------

function TransferFunctionEditor({
  preset,
  opacity,
}: {
  preset: VolumePreset;
  opacity: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Background
    ctx.fillStyle = '#1a1a22';
    ctx.fillRect(0, 0, w, h);

    // Draw opacity curve
    const fn = PRESETS[preset].opacityFn;
    const cm: ColormapName = PRESETS[preset].colormap ?? 'Viridis';

    // Colormap bar at bottom
    for (let x = 0; x < w; x++) {
      const t = x / (w - 1);
      const [r, g, b] = applyColormap(t, cm);
      ctx.fillStyle = `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
      ctx.fillRect(x, h - 6, 1, 6);
    }

    // Opacity curve
    ctx.beginPath();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    for (let x = 0; x < w; x++) {
      const t = x / (w - 1);
      const o = fn(t) * opacity;
      const y = (h - 8) - o * (h - 10);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Fill under curve
    ctx.lineTo(w - 1, h - 8);
    ctx.lineTo(0, h - 8);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fill();

    // Labels
    ctx.fillStyle = '#666';
    ctx.font = '8px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('0', 2, h - 8);
    ctx.textAlign = 'right';
    ctx.fillText('1', w - 2, h - 8);
    ctx.textAlign = 'left';
    ctx.fillText('opacity', 2, 8);
  }, [preset, opacity]);

  return (
    <canvas
      ref={canvasRef}
      width={180}
      height={60}
      style={{
        width: '100%',
        height: 60,
        borderRadius: 4,
        border: '1px solid var(--border-subtle, #333)',
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// VolumeRender Panel
// ---------------------------------------------------------------------------

export function VolumeRender({
  meshData,
  activeField,
  currentStepIndex,
  config,
  onConfigChange,
}: VolumeRenderProps) {
  const update = (partial: Partial<VolumeRenderConfig>) => {
    onConfigChange({ ...config, ...partial });
  };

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
          Volume Rendering
        </span>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={(e) => update({ enabled: e.target.checked })}
            style={{ accentColor: 'var(--accent-primary, #3b82f6)' }}
          />
          <span style={{ fontSize: 10, color: 'var(--text-secondary, #a1a1aa)' }}>Enable</span>
        </label>
      </div>

      {/* Preset selector */}
      <div style={{ marginBottom: 8 }}>
        <label style={{ fontSize: 9, color: 'var(--text-tertiary, #888)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          Transfer Function Preset
        </label>
        <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
          {(Object.keys(PRESETS) as VolumePreset[]).map((p) => (
            <button
              key={p}
              onClick={() => update({ preset: p })}
              style={{
                padding: '4px 8px',
                fontSize: 10,
                fontWeight: config.preset === p ? 600 : 400,
                border: config.preset === p ? '1px solid var(--accent-primary, #3b82f6)' : '1px solid var(--border-subtle, #333)',
                borderRadius: 4,
                background: config.preset === p ? 'var(--accent-subtle, rgba(59,130,246,0.15))' : 'var(--bg-surface, #1a1a22)',
                color: config.preset === p ? 'var(--accent-primary, #3b82f6)' : 'var(--text-secondary, #a1a1aa)',
                cursor: 'pointer',
              }}
            >
              {PRESETS[p].label}
            </button>
          ))}
        </div>
        <p style={{ fontSize: 9, color: 'var(--text-tertiary, #666)', marginTop: 4 }}>
          {PRESETS[config.preset].description}
        </p>
      </div>

      {/* Transfer function preview */}
      <div style={{ marginBottom: 8 }}>
        <label style={{ fontSize: 9, color: 'var(--text-tertiary, #888)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          Transfer Function
        </label>
        <TransferFunctionEditor preset={config.preset} opacity={config.opacity} />
      </div>

      {/* Opacity slider */}
      <div style={{ marginBottom: 8 }}>
        <label style={{ fontSize: 9, color: 'var(--text-tertiary, #888)', display: 'block', marginBottom: 2 }}>
          Global Opacity: {(config.opacity * 100).toFixed(0)}%
        </label>
        <input
          type="range"
          min={0.05}
          max={1}
          step={0.05}
          value={config.opacity}
          onChange={(e) => update({ opacity: parseFloat(e.target.value) })}
          style={{ width: '100%', height: 4, accentColor: 'var(--accent-primary, #3b82f6)' }}
        />
      </div>

      {/* Quality selector */}
      <div style={{ marginBottom: 8 }}>
        <label style={{ fontSize: 9, color: 'var(--text-tertiary, #888)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          Rendering Quality (LOD)
        </label>
        <div style={{ display: 'flex', gap: 3 }}>
          {(Object.keys(QUALITY_SETTINGS) as VolumeQuality[]).map((q) => (
            <button
              key={q}
              onClick={() => update({ quality: q })}
              style={{
                flex: 1,
                padding: '4px 6px',
                fontSize: 10,
                fontWeight: config.quality === q ? 600 : 400,
                border: config.quality === q ? '1px solid var(--accent-primary, #3b82f6)' : '1px solid var(--border-subtle, #333)',
                borderRadius: 4,
                background: config.quality === q ? 'var(--accent-subtle, rgba(59,130,246,0.15))' : 'var(--bg-surface, #1a1a22)',
                color: config.quality === q ? 'var(--accent-primary, #3b82f6)' : 'var(--text-secondary, #a1a1aa)',
                cursor: 'pointer',
                textTransform: 'capitalize',
              }}
            >
              {q}
            </button>
          ))}
        </div>
      </div>

      {/* Volume preview */}
      {config.enabled && (
        <div style={{ marginTop: 8 }}>
          <label style={{ fontSize: 9, color: 'var(--text-tertiary, #888)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Preview
          </label>
          <VolumePreviewCanvas
            meshData={meshData}
            activeField={activeField}
            currentStepIndex={currentStepIndex}
            config={config}
          />
        </div>
      )}
    </div>
  );
}

export default VolumeRender;
