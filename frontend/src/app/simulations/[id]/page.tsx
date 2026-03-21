'use client';

import { useState, useEffect, useRef, useCallback, useMemo, Component, type ReactNode } from 'react';
import { useParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useSimulation } from '@/hooks/use-simulation';
import { TopBar } from '@/components/top-bar';
import SimulationTree from '@/components/simulation-tree';
import PropertiesPanel from '@/components/properties-panel';
import TimelineScrubber from '@/components/timeline-scrubber';
import LogPanel from '@/components/log-panel';
import { apiClient } from '@/lib/api-client';
import { ProbeLineChart } from '@/components/probe-chart';
import { BarChart3 } from 'lucide-react';

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface MeshData {
  vertices: number[];
  cells: number[];
  time_steps: number[];
  fields: {
    [fieldName: string]: number[][];
  };
}

/* ------------------------------------------------------------------ */
/*  Dynamic import for the 3D viewer (no SSR)                          */
/* ------------------------------------------------------------------ */

const VtkViewer = dynamic(
  () => import('@/components/viewer/vtk-viewer').then((m) => m.VtkViewer),
  {
    ssr: false,
    loading: () => (
      <div
        className="flex h-full w-full items-center justify-center"
        style={{ background: 'var(--bg-base)' }}
      >
        <div
          className="h-8 w-8 animate-spin rounded-full border-4 border-t-transparent"
          style={{ borderColor: 'var(--accent-primary)', borderTopColor: 'transparent' }}
        />
      </div>
    ),
  },
);

/* ------------------------------------------------------------------ */
/*  Error boundary for Three.js / WebGL crashes                        */
/* ------------------------------------------------------------------ */

class ViewerErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div
          className="flex h-full items-center justify-center text-center"
          style={{ background: 'var(--bg-base)' }}
        >
          <div>
            <p className="text-sm font-medium" style={{ color: 'var(--status-warning)' }}>
              3D viewer unavailable
            </p>
            <p className="mt-1 text-xs" style={{ color: 'var(--text-tertiary)' }}>
              {this.state.message}
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ------------------------------------------------------------------ */
/*  Helper: compute field min/max                                      */
/* ------------------------------------------------------------------ */

function fieldMinMax(data: number[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const v of data) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

/* ------------------------------------------------------------------ */
/*  Main page component                                                */
/* ------------------------------------------------------------------ */

export default function SimulationViewerPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params.id === 'string' ? params.id : params.id?.[0];
  const { data: simulation, isPending, error } = useSimulation(id);

  // --- Visualization state ---
  const [activeField, setActiveField] = useState('displacement');
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [meshData, setMeshData] = useState<MeshData | null>(null);
  const [isBottomPanelCollapsed, setIsBottomPanelCollapsed] = useState(false);

  // --- Probe state ---
  const [probeData, setProbeData] = useState<any[] | null>(null);
  const [activeProbeId, setActiveProbeId] = useState<string | null>(null);
  const [probeField, setProbeField] = useState<string>('displacement');
  const [isProbesPanelVisible, setIsProbesPanelVisible] = useState(true);

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // --- Load mesh data ---
  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    apiClient
      .getSimulationMesh(id)
      .then((data) => {
        if (!cancelled) {
          const md = data as MeshData;
          setMeshData(md);
          const fields = Object.keys(md.fields ?? {});
          if (fields.length > 0) setActiveField(fields[0]);
          setCurrentStepIndex(0);
        }
      })
      .catch(() => {
        // Mesh may not exist yet for pending simulations; that is fine.
      });

    return () => {
      cancelled = true;
    };
  }, [id]);

  // --- Load probe data ---
  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    apiClient
      .getSimulationProbes(id)
      .then((data: any) => {
        if (!cancelled) {
          // API returns { probe_lines: [...] }
          const probes = Array.isArray(data) ? data : (data?.probe_lines ?? []);
          setProbeData(probes);
          if (probes.length > 0 && !activeProbeId) {
            setActiveProbeId(probes[0].id ?? probes[0].name ?? null);
          }
        }
      })
      .catch(() => {
        // Probes may not exist; that is fine.
      });

    return () => {
      cancelled = true;
    };
  }, [id]);

  // --- Derived values ---
  const timeSteps = meshData?.time_steps ?? [];
  const totalSteps = timeSteps.length;
  const maxStepIndex = Math.max(0, totalSteps - 1);

  const { currentFieldMin, currentFieldMax } = useMemo(() => {
    if (!meshData) return { currentFieldMin: undefined, currentFieldMax: undefined };
    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps) return { currentFieldMin: undefined, currentFieldMax: undefined };
    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return { currentFieldMin: undefined, currentFieldMax: undefined };
    const { min, max } = fieldMinMax(fieldData);
    return { currentFieldMin: min, currentFieldMax: max };
  }, [meshData, activeField, currentStepIndex]);

  // --- Playback logic ---
  useEffect(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    if (!isPlaying || totalSteps <= 1) return;

    const baseIntervalMs = 500;
    const intervalMs = baseIntervalMs / playbackSpeed;

    intervalRef.current = setInterval(() => {
      setCurrentStepIndex((prev) => {
        if (prev >= maxStepIndex) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [isPlaying, playbackSpeed, maxStepIndex, totalSteps]);

  // --- Timeline callbacks ---
  const handlePlayPause = useCallback(() => {
    setIsPlaying((prev) => {
      if (!prev) {
        setCurrentStepIndex((idx) => (idx >= maxStepIndex ? 0 : idx));
      }
      return !prev;
    });
  }, [maxStepIndex]);

  const handleStepForward = useCallback(() => {
    setIsPlaying(false);
    setCurrentStepIndex((prev) => Math.min(maxStepIndex, prev + 1));
  }, [maxStepIndex]);

  const handleStepBackward = useCallback(() => {
    setIsPlaying(false);
    setCurrentStepIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const handleStepChange = useCallback((index: number) => {
    setIsPlaying(false);
    setCurrentStepIndex(index);
  }, []);

  const handleSpeedChange = useCallback((speed: number) => {
    setPlaybackSpeed(speed);
  }, []);

  // --- Loading state ---
  if (isPending) {
    return (
      <div
        className="flex items-center justify-center"
        style={{
          height: '100vh',
          background: 'var(--bg-base)',
        }}
      >
        <div className="flex flex-col items-center gap-3">
          <div
            className="h-10 w-10 animate-spin rounded-full border-4 border-t-transparent"
            style={{
              borderColor: 'var(--accent-primary)',
              borderTopColor: 'transparent',
            }}
          />
          <span className="text-sm" style={{ color: 'var(--text-tertiary)' }}>
            Loading simulation...
          </span>
        </div>
      </div>
    );
  }

  // --- Error state ---
  if (error || !simulation) {
    return (
      <div
        className="flex items-center justify-center"
        style={{
          height: '100vh',
          background: 'var(--bg-base)',
        }}
      >
        <div className="text-center">
          <p className="text-sm font-medium" style={{ color: 'var(--status-error, #ef4444)' }}>
            Simulation not found or failed to load.
          </p>
          {error && (
            <p className="mt-1 text-xs" style={{ color: 'var(--text-tertiary)' }}>
              {error.message}
            </p>
          )}
        </div>
      </div>
    );
  }

  // --- Status detail for TopBar ---
  const statusDetail =
    simulation.status === 'running' && simulation.progress != null
      ? `${simulation.progress}%`
      : simulation.status === 'completed' && simulation.completed_at
        ? `Finished ${new Date(simulation.completed_at).toLocaleDateString()}`
        : undefined;

  // --- Render ---
  return (
    <div
      style={{
        height: '100vh',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--bg-base)',
      }}
    >
      {/* ── Top Bar (48px) ── */}
      <TopBar
        simulationName={simulation.name}
        status={simulation.status}
        detail={statusDetail}
      />

      {/* ── Middle section (flex-1): 3 columns ── */}
      <div
        style={{
          flex: 1,
          display: 'flex',
          overflow: 'hidden',
          minHeight: 0,
        }}
      >
        {/* Left panel: SimulationTree (240px) */}
        <div
          style={{
            width: 240,
            flexShrink: 0,
            overflow: 'hidden',
          }}
        >
          <SimulationTree
            simulation={simulation}
            activeField={activeField}
            onFieldSelect={setActiveField}
          />
        </div>

        {/* Center: Viewport3D + TimelineScrubber */}
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            minWidth: 0,
          }}
        >
          {/* Viewport3D area */}
          <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
            <ViewerErrorBoundary>
              <VtkViewer simulationId={simulation.id} />
            </ViewerErrorBoundary>

            {/* Viewport toolbar — probe panel toggle */}
            <div
              style={{
                position: 'absolute',
                top: 8,
                right: 8,
                zIndex: 10,
                display: 'flex',
                gap: 4,
              }}
            >
              <button
                title={isProbesPanelVisible ? 'Hide probe panel' : 'Show probe panel'}
                onClick={() => setIsProbesPanelVisible((v) => !v)}
                style={{
                  width: 32,
                  height: 32,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 6,
                  border: '1px solid var(--border-primary)',
                  background: isProbesPanelVisible
                    ? 'var(--accent-primary)'
                    : 'var(--bg-elevated)',
                  color: isProbesPanelVisible ? '#fff' : 'var(--text-secondary)',
                  cursor: 'pointer',
                }}
              >
                <BarChart3 size={16} />
              </button>
            </div>
          </div>

          {/* TimelineScrubber (48px) */}
          <TimelineScrubber
            timeSteps={timeSteps}
            currentStepIndex={currentStepIndex}
            isPlaying={isPlaying}
            playbackSpeed={playbackSpeed}
            onStepChange={handleStepChange}
            onPlayPause={handlePlayPause}
            onStepForward={handleStepForward}
            onStepBackward={handleStepBackward}
            onSpeedChange={handleSpeedChange}
          />
        </div>

        {/* Probe Line Analysis panel (380px, toggleable) */}
        {isProbesPanelVisible && (
          <div
            style={{
              width: 380,
              flexShrink: 0,
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              borderLeft: '1px solid var(--border-primary)',
              borderRight: '1px solid var(--border-primary)',
              background: 'var(--bg-surface)',
            }}
          >
            {/* Header */}
            <div
              style={{
                height: 40,
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0 12px',
                borderBottom: '1px solid var(--border-primary)',
              }}
            >
              <span
                className="text-xs font-semibold"
                style={{ color: 'var(--text-primary)', letterSpacing: '0.02em' }}
              >
                Probe Line Analysis
              </span>

              {/* Probe selector dropdown */}
              {probeData && probeData.length > 0 && (
                <select
                  value={activeProbeId ?? ''}
                  onChange={(e) => setActiveProbeId(e.target.value)}
                  style={{
                    fontSize: 11,
                    padding: '2px 6px',
                    borderRadius: 4,
                    border: '1px solid var(--border-primary)',
                    background: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                    outline: 'none',
                    maxWidth: 160,
                  }}
                >
                  {probeData.map((probe: any) => {
                    const probeId = probe.id ?? probe.name;
                    return (
                      <option key={probeId} value={probeId}>
                        {probe.name ?? probeId}
                      </option>
                    );
                  })}
                </select>
              )}
            </div>

            {/* Chart body */}
            <div style={{ flex: 1, overflow: 'auto', padding: 8 }}>
              <ProbeLineChart
                probeData={probeData}
                activeProbeId={activeProbeId}
                field={probeField}
                currentStepIndex={currentStepIndex}
              />
            </div>
          </div>
        )}

        {/* Right panel: PropertiesPanel (280px) */}
        <div
          style={{
            width: 280,
            flexShrink: 0,
            overflow: 'hidden',
          }}
        >
          <PropertiesPanel
            simulation={simulation}
            fieldMin={currentFieldMin}
            fieldMax={currentFieldMax}
            activeField={activeField}
          />
        </div>
      </div>

      {/* ── Bottom: LogPanel (180px or 32px when collapsed) ── */}
      <LogPanel
        simulation={simulation}
        isCollapsed={isBottomPanelCollapsed}
        onToggleCollapse={() => setIsBottomPanelCollapsed((prev) => !prev)}
      />
    </div>
  );
}
