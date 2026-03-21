'use client';

import { useState, useEffect, useRef, useCallback, useMemo, Component, type ReactNode } from 'react';
import { useParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useSimulation } from '@/hooks/use-simulation';
import { apiClient } from '@/lib/api-client';

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface MeshData {
  vertices: number[];
  cells: number[];
  time_steps: number[];
  fields: { [fieldName: string]: number[][] };
}

interface ProbeLineData {
  id: string;
  label: string;
  positions: number[];
  timesteps: {
    time: number;
    step: number;
    displacement_z: number[];
    pressure: number[];
    von_mises: number[];
  }[];
}

/* ------------------------------------------------------------------ */
/*  Dynamic imports (all heavy components loaded client-only)          */
/* ------------------------------------------------------------------ */

const Fallback = () => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', background: 'var(--bg-base, #0a0a0f)' }}>
    <div style={{ width: 24, height: 24, border: '3px solid #00d4ff', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
  </div>
);

const TopBar = dynamic(() => import('@/components/top-bar').then(m => m.TopBar ?? m.default), { ssr: false, loading: Fallback });
const SimulationTree = dynamic(() => import('@/components/simulation-tree'), { ssr: false, loading: Fallback });
const PropertiesPanel = dynamic(() => import('@/components/properties-panel'), { ssr: false, loading: Fallback });
const TimelineScrubber = dynamic(() => import('@/components/timeline-scrubber'), { ssr: false, loading: Fallback });
const LogPanel = dynamic(() => import('@/components/log-panel'), { ssr: false, loading: Fallback });
const VtkViewer = dynamic(() => import('@/components/viewer/vtk-viewer').then(m => m.VtkViewer), { ssr: false, loading: Fallback });
const ProbeLineChart = dynamic(() => import('@/components/probe-chart').then(m => m.ProbeLineChart ?? m.default), { ssr: false, loading: Fallback });

/* ------------------------------------------------------------------ */
/*  Error boundary                                                     */
/* ------------------------------------------------------------------ */

class SafeBoundary extends Component<{ name: string; children: ReactNode }, { hasError: boolean; msg: string }> {
  constructor(props: { name: string; children: ReactNode }) {
    super(props);
    this.state = { hasError: false, msg: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, msg: error.message };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', padding: 16, background: 'var(--bg-surface, #111118)' }}>
          <div style={{ textAlign: 'center' }}>
            <p style={{ fontSize: 12, fontWeight: 500, color: 'var(--status-warning, #ffb020)' }}>{this.props.name} unavailable</p>
            <p style={{ fontSize: 11, color: 'var(--text-tertiary, #606070)', marginTop: 4 }}>{this.state.msg}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ------------------------------------------------------------------ */
/*  Helper                                                             */
/* ------------------------------------------------------------------ */

function fieldMinMax(data: number[]): { min: number; max: number } {
  let min = Infinity, max = -Infinity;
  for (const v of data) { if (v < min) min = v; if (v > max) max = v; }
  return { min, max };
}

/* ------------------------------------------------------------------ */
/*  Main page                                                          */
/* ------------------------------------------------------------------ */

export default function SimulationViewerPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params.id === 'string' ? params.id : params.id?.[0];
  const { data: simulation, isPending, error } = useSimulation(id);

  const [activeField, setActiveField] = useState('displacement');
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [meshData, setMeshData] = useState<MeshData | null>(null);
  const [probeData, setProbeData] = useState<ProbeLineData[] | null>(null);
  const [activeProbeId, setActiveProbeId] = useState<string | null>(null);
  const [probeField, setProbeField] = useState<'displacement_z' | 'pressure' | 'von_mises'>('displacement_z');
  const [isBottomPanelCollapsed, setIsBottomPanelCollapsed] = useState(false);
  const [isProbesPanelVisible, setIsProbesPanelVisible] = useState(true);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Load mesh data
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    apiClient.getSimulationMesh(id)
      .then((data) => { if (!cancelled) { const md = data as MeshData; setMeshData(md); const f = Object.keys(md.fields ?? {}); if (f.length > 0) setActiveField(f[0]); setCurrentStepIndex(0); } })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [id]);

  // Load probe data
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    apiClient.getSimulationProbes(id)
      .then((data: unknown) => {
        if (cancelled) return;
        const raw = data as { probe_lines?: ProbeLineData[] };
        const lines = raw.probe_lines ?? (Array.isArray(data) ? data as ProbeLineData[] : []);
        setProbeData(lines);
        if (lines.length > 0) setActiveProbeId(lines[0].id);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [id]);

  // Derived
  const timeSteps = meshData?.time_steps ?? [];
  const totalSteps = timeSteps.length;
  const maxStepIndex = Math.max(0, totalSteps - 1);

  const { currentFieldMin, currentFieldMax } = useMemo(() => {
    if (!meshData) return { currentFieldMin: undefined, currentFieldMax: undefined };
    const fs = meshData.fields[activeField];
    if (!fs) return { currentFieldMin: undefined, currentFieldMax: undefined };
    const si = Math.min(currentStepIndex, fs.length - 1);
    const fd = fs[si];
    if (!fd) return { currentFieldMin: undefined, currentFieldMax: undefined };
    const { min, max } = fieldMinMax(fd);
    return { currentFieldMin: min, currentFieldMax: max };
  }, [meshData, activeField, currentStepIndex]);

  // Playback
  useEffect(() => {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
    if (!isPlaying || totalSteps <= 1) return;
    const ms = 500 / playbackSpeed;
    intervalRef.current = setInterval(() => {
      setCurrentStepIndex(prev => { if (prev >= maxStepIndex) { setIsPlaying(false); return prev; } return prev + 1; });
    }, ms);
    return () => { if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; } };
  }, [isPlaying, playbackSpeed, maxStepIndex, totalSteps]);

  const handlePlayPause = useCallback(() => {
    setIsPlaying(prev => { if (!prev) setCurrentStepIndex(idx => idx >= maxStepIndex ? 0 : idx); return !prev; });
  }, [maxStepIndex]);
  const handleStepForward = useCallback(() => { setIsPlaying(false); setCurrentStepIndex(p => Math.min(maxStepIndex, p + 1)); }, [maxStepIndex]);
  const handleStepBackward = useCallback(() => { setIsPlaying(false); setCurrentStepIndex(p => Math.max(0, p - 1)); }, []);
  const handleStepChange = useCallback((i: number) => { setIsPlaying(false); setCurrentStepIndex(i); }, []);
  const handleSpeedChange = useCallback((s: number) => setPlaybackSpeed(s), []);

  // Loading
  if (isPending) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-base, #0a0a0f)' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ width: 40, height: 40, border: '4px solid #00d4ff', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto' }} />
          <p style={{ marginTop: 12, fontSize: 13, color: 'var(--text-tertiary, #606070)' }}>Loading simulation...</p>
        </div>
        <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
      </div>
    );
  }

  // Error
  if (error || !simulation) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-base, #0a0a0f)' }}>
        <div style={{ textAlign: 'center' }}>
          <p style={{ fontSize: 14, fontWeight: 500, color: '#ff4060' }}>Simulation not found or failed to load.</p>
          {error && <p style={{ marginTop: 8, fontSize: 12, color: '#606070' }}>{error.message}</p>}
        </div>
      </div>
    );
  }

  const statusDetail = simulation.status === 'running' && simulation.progress != null
    ? `${simulation.progress}%`
    : simulation.status === 'completed' && simulation.completed_at
      ? `Finished ${new Date(simulation.completed_at).toLocaleDateString()}`
      : undefined;

  const activeProbe = probeData?.find(p => p.id === activeProbeId) ?? null;

  return (
    <div style={{ height: '100vh', overflow: 'hidden', display: 'flex', flexDirection: 'column', background: 'var(--bg-base, #0a0a0f)' }}>
      <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>

      {/* Top Bar */}
      <SafeBoundary name="TopBar">
        <TopBar simulationName={simulation.name} status={simulation.status} detail={statusDetail} />
      </SafeBoundary>

      {/* Middle */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', minHeight: 0 }}>
        {/* Left: Tree */}
        <div style={{ width: 240, flexShrink: 0, overflow: 'hidden' }}>
          <SafeBoundary name="SimulationTree">
            <SimulationTree simulation={simulation} activeField={activeField} onFieldSelect={setActiveField} />
          </SafeBoundary>
        </div>

        {/* Center: Viewport + Timeline */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0 }}>
          <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
            <SafeBoundary name="3D Viewer">
              <VtkViewer simulationId={simulation.id} />
            </SafeBoundary>

            {/* Probe toggle button */}
            <button
              title={isProbesPanelVisible ? 'Hide probes' : 'Show probes'}
              onClick={() => setIsProbesPanelVisible(v => !v)}
              style={{
                position: 'absolute', top: 8, right: 8, zIndex: 10,
                width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center',
                borderRadius: 6, border: '1px solid var(--border-subtle, #1e1e2a)',
                background: isProbesPanelVisible ? 'var(--accent-primary, #00d4ff)' : 'var(--bg-elevated, #1a1a24)',
                color: isProbesPanelVisible ? '#fff' : 'var(--text-secondary, #a0a0b0)',
                cursor: 'pointer', fontSize: 14,
              }}
            >
              &#x1F4CA;
            </button>
          </div>

          <SafeBoundary name="Timeline">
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
          </SafeBoundary>
        </div>

        {/* Probe panel */}
        {isProbesPanelVisible && (
          <div style={{ width: 380, flexShrink: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', borderLeft: '1px solid var(--border-subtle, #1e1e2a)', background: 'var(--bg-surface, #111118)' }}>
            <div style={{ height: 40, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 12px', borderBottom: '1px solid var(--border-subtle, #1e1e2a)' }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary, #f0f0f5)', letterSpacing: '0.02em' }}>Probe Line Analysis</span>
              {probeData && probeData.length > 0 && (
                <select
                  value={activeProbeId ?? ''}
                  onChange={e => setActiveProbeId(e.target.value)}
                  style={{ fontSize: 11, padding: '2px 6px', borderRadius: 4, border: '1px solid var(--border-subtle, #1e1e2a)', background: 'var(--bg-elevated, #1a1a24)', color: 'var(--text-secondary, #a0a0b0)' }}
                >
                  {probeData.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              )}
            </div>
            <div style={{ flex: 1, minHeight: 0 }}>
              <SafeBoundary name="Probe Chart">
                <ProbeLineChart
                  probeData={activeProbe as never}
                  activeField={probeField}
                  currentStepIndex={currentStepIndex}
                  onFieldChange={setProbeField}
                />
              </SafeBoundary>
            </div>
          </div>
        )}

        {/* Right: Properties */}
        <div style={{ width: 280, flexShrink: 0, overflow: 'hidden' }}>
          <SafeBoundary name="Properties">
            <PropertiesPanel
              simulation={simulation}
              fieldMin={currentFieldMin}
              fieldMax={currentFieldMax}
              activeField={activeField}
            />
          </SafeBoundary>
        </div>
      </div>

      {/* Bottom: Logs */}
      <SafeBoundary name="Log Panel">
        <LogPanel
          simulation={simulation}
          isCollapsed={isBottomPanelCollapsed}
          onToggleCollapse={() => setIsBottomPanelCollapsed(v => !v)}
        />
      </SafeBoundary>
    </div>
  );
}
