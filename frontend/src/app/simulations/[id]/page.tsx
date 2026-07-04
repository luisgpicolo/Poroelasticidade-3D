'use client';

import { useState, useEffect, useRef, useCallback, useMemo, Component, type ReactNode } from 'react';
import { useParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { PanelLeft, PanelRight, BarChart3, ChevronDown, ChevronUp, Grid3X3, Lock, MoveHorizontal, MoveVertical, Droplets, Ban, Timer, Ruler, Hash, Eye, Target } from 'lucide-react';
import { useSimulation } from '@/hooks/use-simulation';
import { apiClient } from '@/lib/api-client';
import { ErrorBoundary } from '@/components/error-boundary';
import { Spinner } from '@/components/ui/loading';

/* ------------------------------------------------------------------ */
/*  FEM Element type presets (must match _store.ts IDs)                */
/* ------------------------------------------------------------------ */

const ELEMENT_SUFFIXES = [
  { suffix: 'tet4',  label: 'Tet4',   fullName: 'Tetraedro Linear (4 nós)',        nodes: 4,  order: 'Linear' },
  { suffix: 'tet10', label: 'Tet10',  fullName: 'Tetraedro Quadrático (10 nós)',   nodes: 10, order: 'Quadrático' },
  { suffix: 'hex8',  label: 'Hex8',   fullName: 'Hexaedro Trilinear (8 nós)',      nodes: 8,  order: 'Linear' },
  { suffix: 'hex27', label: 'Hex27',  fullName: 'Hexaedro Lagrangiano (27 nós)',   nodes: 27, order: 'Quadrático' },
];

/** Derive element variant IDs from the current simulation ID */
function getVariantIds(currentId: string | undefined) {
  if (!currentId) return null;
  // Check if the ID ends with an element suffix
  for (const elem of ELEMENT_SUFFIXES) {
    if (currentId.endsWith(`-${elem.suffix}`)) {
      const baseId = currentId.slice(0, -(elem.suffix.length + 1));
      return {
        baseId,
        currentSuffix: elem.suffix,
        variants: ELEMENT_SUFFIXES.map(e => ({
          ...e,
          id: `${baseId}-${e.suffix}`,
          isActive: e.suffix === elem.suffix,
        })),
      };
    }
  }
  return null;
}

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
/*  Dynamic imports (heavy components, client-only)                    */
/* ------------------------------------------------------------------ */

const Fallback = () => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', background: 'var(--bg-base, #000000)' }}>
    <Spinner size={24} />
  </div>
);

/* Dynamic imports (ssr: false) for heavy/canvas components */
const ThreeJsViewer = dynamic(() => import('@/components/viewer/vtk-viewer').then(m => m.VtkViewer), { ssr: false, loading: Fallback });
const ProbeLineChart = dynamic(() => import('@/components/probe-chart').then(m => m.ProbeLineChart ?? m.default), { ssr: false, loading: Fallback });

/* Static imports for lightweight UI panels */
import { TopBar } from '@/components/top-bar';
import SimulationTree from '@/components/simulation-tree';
import PropertiesPanel from '@/components/properties-panel';
import TimelineScrubber from '@/components/timeline-scrubber';
import LogPanel from '@/components/log-panel';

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
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', padding: 16, background: 'var(--bg-surface, #050506)' }}>
          <div style={{ textAlign: 'center' }}>
            <p style={{ fontSize: 12, fontWeight: 500, color: 'var(--status-warning, #fbbf24)' }}>{this.props.name} indisponível</p>
            <p style={{ fontSize: 11, color: 'var(--text-tertiary, #707088)', marginTop: 4 }}>{this.state.msg}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function fieldMinMax(data: number[]): { min: number; max: number } {
  let min = Infinity, max = -Infinity;
  for (const v of data) { if (v < min) min = v; if (v > max) max = v; }
  return { min, max };
}

/** Small icon toggle button at panel edges */
function PanelToggle({ onClick, title, children, style }: {
  onClick: () => void;
  title: string;
  children: ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      style={{
        width: 24,
        height: 24,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: '1px solid var(--border-subtle, #0e0e12)',
        borderRadius: 4,
        background: 'var(--bg-elevated, #0a0a0c)',
        color: 'var(--text-secondary, #b0b0c0)',
        cursor: 'pointer',
        padding: 0,
        flexShrink: 0,
        ...style,
      }}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/*  Main page                                                          */
/* ------------------------------------------------------------------ */

export default function SimulationViewerPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params.id === 'string' ? params.id : params.id?.[0];
  const router = useRouter();
  const { data: simulation, isPending, error } = useSimulation(id);

  /* ---- Field / playback state ---- */
  const [activeField, setActiveField] = useState('displacement');
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [meshData, setMeshData] = useState<MeshData | null>(null);
  const [probeData, setProbeData] = useState<ProbeLineData[] | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [activeProbeId, setActiveProbeId] = useState<string | null>(null);
  const [probeField, setProbeField] = useState<'displacement_z' | 'pressure' | 'von_mises'>('displacement_z');
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /* ---- Viewer mode ---- */

  /* ---- Panel visibility state ---- */
  const [leftPanelOpen, setLeftPanelOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [probesPanelOpen, setProbesPanelOpen] = useState(false);
  const [bottomPanelCollapsed, setBottomPanelCollapsed] = useState(true);

  /* ---- Reset all visualization state when simulation ID changes ---- */
  useEffect(() => {
    // Clear stale data immediately so the UI shows loading state
    setMeshData(null);
    setProbeData(null);
    setActiveProbeId(null);
    setCurrentStepIndex(0);
    setIsPlaying(false);
    setActiveField('displacement');
  }, [id]);

  /* ---- Load mesh + probe data (sequential: seed server → fetch mesh → fetch probes) ---- */
  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    const applyMesh = (md: MeshData) => {
      if (cancelled) return;
      setMeshData(md);
      const f = Object.keys(md.fields ?? {});
      if (f.length > 0) setActiveField(f[0]);
      setCurrentStepIndex(0);
    };

    const loadMeshFromLocalStorage = (): boolean => {
      try {
        const raw = localStorage.getItem(`poro3d_mesh_${id}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          const md = (parsed.data ?? parsed) as MeshData;
          if (md.vertices?.length > 0) { applyMesh(md); return true; }
        }
      } catch { /* ignore */ }
      return false;
    };

    const loadProbesFromLocalStorage = (): boolean => {
      try {
        const raw = localStorage.getItem(`poro3d_probes_${id}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          const probes = parsed.probe_lines ?? (Array.isArray(parsed) ? parsed : []);
          if (probes.length > 0) {
            setProbeData(probes);
            setActiveProbeId(probes[0].id);
            setProbesPanelOpen(true);
            return true;
          }
        }
      } catch { /* ignore */ }
      return false;
    };

    (async () => {
      // Step 1: Seed the server with simulation params so mesh/probes
      // endpoints use the user's actual material_properties, not hardcoded defaults.
      // This is critical on Vercel where each serverless instance has an empty store.
      const simData = simulation ?? (() => {
        try {
          const raw = localStorage.getItem(`poro3d_sim_${id}`);
          if (raw) { const p = JSON.parse(raw); return p.data ?? p; }
        } catch { /* ignore */ }
        return null;
      })();

      if (simData) {
        try {
          await fetch(`/api/v1/simulations/${id}/mesh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ simulation: simData }),
          });
        } catch { /* ignore — GET will use fallback */ }
      }
      if (cancelled) return;

      // Step 2: Fetch mesh data (server now has correct params)
      try {
        const data = await apiClient.getSimulationMesh(id);
        applyMesh(data as MeshData);
      } catch (err) {
        console.error('[MeshData] API failed, checking localStorage:', err);
        if (!cancelled) {
          if (!loadMeshFromLocalStorage()) setMeshData(null);
        }
      }
      if (cancelled) return;

      // Step 3: Fetch probe data (server still has correct params from step 1)
      setProbeError(null);
      try {
        const data: unknown = await apiClient.getSimulationProbes(id);
        if (cancelled) return;
        const raw = data as { probe_lines?: ProbeLineData[] };
        const lines = raw.probe_lines ?? (Array.isArray(data) ? data as ProbeLineData[] : []);
        setProbeData(lines);
        if (lines.length > 0) {
          setActiveProbeId(lines[0].id);
          setProbesPanelOpen(true);
        }
      } catch (err) {
        if (cancelled) return;
        console.error('[ProbeData] API failed, checking localStorage:', err);
        if (!loadProbesFromLocalStorage()) {
          setProbeError(err instanceof Error ? err.message : 'Falha ao carregar dados da sonda');
          setProbeData(null);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [id, simulation]);

  /* ---- Derived ---- */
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

  /* Max values per field (independent of active field selection) */
  const { maxDisplacement, maxPressure, maxVonMises } = useMemo(() => {
    if (!meshData) return { maxDisplacement: undefined, maxPressure: undefined, maxVonMises: undefined };
    const si = Math.min(currentStepIndex, (meshData.time_steps?.length ?? 1) - 1);
    const getMax = (fieldName: string): number | undefined => {
      const steps = meshData.fields[fieldName];
      if (!steps) return undefined;
      const data = steps[Math.min(si, steps.length - 1)];
      if (!data) return undefined;
      return fieldMinMax(data).max;
    };
    return {
      maxDisplacement: getMax('displacement'),
      maxPressure: getMax('pressure'),
      maxVonMises: getMax('von_mises'),
    };
  }, [meshData, currentStepIndex]);

  /* Size of the visualization mesh actually rendered (nodes + surface faces),
   * so the card can contrast it with the FEM target element count. */
  const shownMesh = useMemo(() => {
    if (!meshData) return { nodes: 0, faces: 0 };
    const nodes = Math.floor((meshData.vertices?.length ?? 0) / 3);
    const cells = meshData.cells ?? [];
    let faces = 0;
    let ptr = 0;
    while (ptr < cells.length) {
      faces++;
      ptr += (cells[ptr] ?? 0) + 1;
    }
    return { nodes, faces };
  }, [meshData]);

  /* ---- Playback ---- */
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

  /* ---- Element variant bar (available during loading/error for navigation) ---- */
  const variantsForBar = getVariantIds(id);
  const renderElementBar = () => {
    if (!variantsForBar) return null;
    const activeElem = ELEMENT_SUFFIXES.find(e => e.suffix === variantsForBar.currentSuffix);
    return (
      <div style={{
        height: 36, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8,
        padding: '0 12px', background: 'var(--bg-surface, #050506)',
        borderBottom: '1px solid var(--border-subtle, #0e0e12)',
      }}>
        <Grid3X3 size={14} style={{ color: 'var(--text-tertiary, #707088)', flexShrink: 0 }} />
        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary, #b0b0c0)', whiteSpace: 'nowrap' }}>
          Elemento FEM:
        </span>
        <div style={{ display: 'flex', gap: 3 }}>
          {variantsForBar.variants.map((v) => (
            <button key={v.id}
              onClick={() => { if (!v.isActive) router.push(`/simulations/${v.id}`); }}
              title={`${v.fullName} — ${v.order}, ${v.nodes} nós/elemento`}
              style={{
                padding: '4px 10px', fontSize: 11, fontFamily: 'var(--font-mono)',
                fontWeight: v.isActive ? 600 : 400,
                color: v.isActive ? '#fff' : 'var(--text-secondary, #b0b0c0)',
                background: v.isActive ? 'var(--accent-primary, #2dd4bf)' : 'var(--bg-elevated, #0a0a0c)',
                border: v.isActive ? '1px solid var(--accent-primary, #2dd4bf)' : '1px solid var(--border-subtle, #0e0e12)',
                borderRadius: 4, cursor: v.isActive ? 'default' : 'pointer',
                transition: 'all 150ms ease', whiteSpace: 'nowrap',
              }}
            >{v.label}</button>
          ))}
        </div>
        {activeElem && (
          <span style={{ fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--text-tertiary, #707088)' }}>
            {activeElem.fullName} · {activeElem.nodes} nós/elem · {activeElem.order}
          </span>
        )}
      </div>
    );
  };

  /* ---- Loading state ---- */
  if (isPending) {
    return (
      <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg-base, #000000)' }}>
        {renderElementBar()}
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ textAlign: 'center' }}>
            <Spinner size={40} />
            <p style={{ marginTop: 12, fontSize: 13, color: 'var(--text-tertiary, #707088)' }}>Carregando simulação…</p>
          </div>
        </div>
      </div>
    );
  }

  /* ---- Error state ---- */
  if (error || !simulation) {
    const debugInfo = {
      id,
      error: error ? { name: error.name, message: error.message, stack: error.stack?.split('\n').slice(0, 3).join('\n') } : null,
      simulationIsNull: !simulation,
      isPending,
      url: typeof window !== 'undefined' ? window.location.href : 'SSR',
      localStorage_keys: typeof window !== 'undefined'
        ? Object.keys(localStorage).filter(k => k.startsWith('poro3d_')).join(', ') || '(none)'
        : 'SSR',
      timestamp: new Date().toISOString(),
    };
    const debugText = JSON.stringify(debugInfo, null, 2);

    return (
      <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg-base, #000000)' }}>
        {renderElementBar()}
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <div style={{ textAlign: 'center', maxWidth: 600 }}>
            <p style={{ fontSize: 14, fontWeight: 500, color: 'var(--status-error, #f87171)' }}>Simulação não encontrada ou falha ao carregar.</p>
            {error && <p style={{ marginTop: 8, fontSize: 12, color: 'var(--text-tertiary, #707088)' }}>{error.message}</p>}
            <details style={{ marginTop: 16, textAlign: 'left' }}>
              <summary style={{ fontSize: 11, color: 'var(--text-tertiary, #707088)', cursor: 'pointer', userSelect: 'none' }}>
                Informações de depuração (copie e cole)
              </summary>
              <pre
                onClick={(e) => {
                  const el = e.currentTarget;
                  if (typeof window !== 'undefined') {
                    navigator.clipboard.writeText(el.textContent ?? '').then(() => {
                      el.style.borderColor = 'var(--status-success, #34d399)';
                      setTimeout(() => { el.style.borderColor = 'var(--border-subtle, #0e0e12)'; }, 1500);
                    });
                  }
                }}
                style={{
                  marginTop: 8,
                  padding: 12,
                  background: 'rgba(0,0,0,0.4)',
                  border: '1px solid var(--border-subtle, #0e0e12)',
                  borderRadius: 6,
                  fontSize: 10,
                  fontFamily: 'var(--font-mono, monospace)',
                  color: 'var(--text-secondary, #b0b0c0)',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all',
                  cursor: 'pointer',
                  transition: 'border-color 300ms',
                  maxHeight: 200,
                  overflow: 'auto',
                }}
                title="Clique para copiar"
              >
                {debugText}
              </pre>
            </details>
          </div>
        </div>
      </div>
    );
  }

  const statusDetail = simulation.status === 'running' && simulation.progress != null
    ? `${simulation.progress}%`
    : simulation.status === 'completed' && simulation.completed_at
      ? `Concluída em ${new Date(simulation.completed_at).toLocaleDateString('pt-BR')}`
      : undefined;

  const activeProbe = probeData?.find(p => p.id === activeProbeId) ?? probeData?.[0] ?? null;

  const bottomHeight = bottomPanelCollapsed ? 32 : 160;

  /* ================================================================ */
  /*  RENDER                                                           */
  /* ================================================================ */

  return (
    <ErrorBoundary name="Simulation Viewer">
    <div style={{
      height: '100vh',
      width: '100vw',
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      background: 'var(--bg-base, #000000)',
    }}>
      {/* ======== TOP BAR (44px) ======== */}
      <div style={{ height: 44, flexShrink: 0, borderBottom: '1px solid var(--border-subtle, #0e0e12)' }}>
        <SafeBoundary name="TopBar">
          <TopBar simulationName={simulation.name} status={simulation.status} detail={statusDetail} />
        </SafeBoundary>
      </div>

      {/* ======== ELEMENT TYPE SELECTOR BAR (36px) ======== */}
      {renderElementBar()}

      {/* ======== MIDDLE ROW (flex-1) ======== */}
      <div style={{
        flex: 1,
        display: 'flex',
        overflow: 'hidden',
        minHeight: 0,
      }}>

        {/* ---- LEFT PANEL: SimTree (220px, collapsible) ---- */}
        <div style={{
          width: leftPanelOpen ? 220 : 0,
          flexShrink: 0,
          overflow: 'hidden',
          transition: 'width 0.2s ease',
          background: 'var(--bg-surface, #050506)',
          borderRight: leftPanelOpen ? '1px solid var(--border-subtle, #0e0e12)' : 'none',
          display: 'flex',
          flexDirection: 'column',
        }}>
          {/* Tree header with collapse toggle */}
          <div style={{
            height: 36,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 8px',
            borderBottom: '1px solid var(--border-subtle, #0e0e12)',
          }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary, #b0b0c0)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Árvore da Simulação
            </span>
            <PanelToggle onClick={() => setLeftPanelOpen(false)} title="Recolher painel esquerdo">
              <PanelLeft size={14} />
            </PanelToggle>
          </div>
          <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
            <SafeBoundary name="SimulationTree">
              <SimulationTree simulation={simulation} activeField={activeField} onFieldSelect={setActiveField} />
            </SafeBoundary>
          </div>
        </div>

        {/* Left panel expand button (visible when collapsed) */}
        {!leftPanelOpen && (
          <div style={{
            width: 28,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'center',
            paddingTop: 8,
            background: 'var(--bg-surface, #050506)',
            borderRight: '1px solid var(--border-subtle, #0e0e12)',
          }}>
            <PanelToggle onClick={() => setLeftPanelOpen(true)} title="Expandir painel esquerdo">
              <PanelLeft size={14} />
            </PanelToggle>
          </div>
        )}

        {/* ---- CENTER: Viewport + Timeline ---- */}
        <div style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          minWidth: 0,
        }}>
          {/* Viewport (flex-1, fills ALL remaining space) */}
          <div style={{ flex: 1, position: 'relative', minHeight: 0, overflow: 'hidden' }}>
            <SafeBoundary name="3D Viewer">
              <ThreeJsViewer
                simulationId={simulation.id}
                activeField={activeField}
                currentStepIndex={currentStepIndex}
                onFieldChange={setActiveField}
                onMeshDataLoaded={(md) => {
                  setMeshData(md);
                  const fields = Object.keys(md.fields ?? {});
                  if (fields.length > 0) setActiveField(fields[0]);
                  setCurrentStepIndex(0);
                }}
              />
            </SafeBoundary>

            {/* Simulation info overlay (top-left of viewport) — collapsible */}
            <details
              open
              style={{
                position: 'absolute',
                top: 8,
                left: 8,
                zIndex: 10,
                maxWidth: 420,
                maxHeight: 'calc(100% - 60px)',
                overflowY: 'auto',
                background: 'rgba(9,9,11,0.90)',
                backdropFilter: 'blur(12px)',
                borderRadius: 'var(--radius-lg, 8px)',
                border: '1px solid var(--border-subtle, #0e0e12)',
                padding: '10px 14px',
                animation: 'fade-in 0.5s ease',
              }}
            >
              <summary style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary, #f0f0f2)', cursor: 'pointer', marginBottom: 6, listStyle: 'none', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 10, color: 'var(--text-secondary)' }}>▼</span>
                {simulation.name}
              </summary>
              <div style={{ fontSize: 11, lineHeight: 1.7, color: 'var(--text-secondary, #b0b0c0)', whiteSpace: 'pre-line' }}>
                {simulation.description || 'Sem descrição.'}
              </div>
              {/* Boundary conditions summary — structured display */}
              {(() => {
                const bcs = simulation.boundary_conditions;
                if (!bcs) return null;

                const badgeStyle = (bg: string, fg: string): React.CSSProperties => ({
                  fontSize: 10,
                  fontFamily: 'var(--font-mono)',
                  padding: '2px 8px',
                  borderRadius: 4,
                  background: bg,
                  color: fg,
                  border: `1px solid ${fg}`,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                });
                const sectionLabel: React.CSSProperties = {
                  fontSize: 9,
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.08em',
                  color: 'var(--text-tertiary, #707088)',
                  marginBottom: 3,
                  marginTop: 8,
                };
                const rowStyle: React.CSSProperties = {
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 4,
                  marginBottom: 2,
                };

                // Colors
                const fixed  = { bg: 'rgba(248,113,113,0.12)',  fg: 'var(--status-error, #f87171)' };
                const sealed = { bg: 'rgba(248,113,113,0.12)',  fg: 'var(--status-error, #f87171)' };
                const drained = { bg: 'rgba(52,211,153,0.12)', fg: 'var(--status-success, #34d399)' };
                const roller = { bg: 'rgba(45,212,191,0.12)',   fg: 'var(--accent-primary, #2dd4bf)' };
                const compression = { bg: 'rgba(251,191,36,0.12)', fg: 'var(--accent-warm, #fbbf24)' };

                // Extract traction BCs (loading)
                const tractionBcs = bcs.displacement?.filter(bc => bc.type === 'traction') ?? [];
                // Extract displacement BCs (fixed / roller)
                const dispBcs = bcs.displacement?.filter(bc => bc.type !== 'traction') ?? [];
                // Group displacement faces
                const fixedFaces = dispBcs.filter(bc => bc.type === 'displacement');
                const rollerFaces = dispBcs.filter(bc => (bc.type as string) === 'roller');
                const freeFaces: string[] = [];
                // Determine free faces: faces with traction that are not also in fixed/roller
                const constrainedFaceSet = new Set([
                  ...fixedFaces.map(bc => bc.face),
                  ...rollerFaces.map(bc => bc.face),
                ]);
                for (const t of tractionBcs) {
                  if (!constrainedFaceSet.has(t.face)) freeFaces.push(t.face);
                }

                // Group pressure BCs
                const drainedFaces = bcs.pressure?.filter(bc => bc.type === 'pressure' && bc.value === 0) ?? [];
                const sealedFaces = bcs.pressure?.filter(bc => bc.type === 'flux' && bc.value === 0) ?? [];

                // Collapse lateral faces into a single label
                const lateralSet = new Set(['left', 'right', 'front', 'back']);
                const collapseLaterals = (faces: string[]): string[] => {
                  const laterals = faces.filter(f => lateralSet.has(f));
                  const others = faces.filter(f => !lateralSet.has(f));
                  if (laterals.length === 4) return [...others, 'laterals'];
                  return [...others, ...laterals];
                };

                return (
                  <>
                    {/* LOADING */}
                    {tractionBcs.length > 0 && (
                      <>
                        <div style={sectionLabel}>Carregamento</div>
                        <div style={rowStyle}>
                          {tractionBcs.map((bc, i) => {
                            const val = typeof bc.value === 'number' ? bc.value : 0;
                            const label = val < 0 ? 'compressão' : 'tração';
                            return (
                              <span key={`t${i}`} style={badgeStyle(compression.bg, compression.fg)}>
                                {`σ_zz = ${val.toExponential(2)} Pa (${label} em ${bc.face})`}
                              </span>
                            );
                          })}
                        </div>
                      </>
                    )}

                    {/* DISPLACEMENT BCs */}
                    {dispBcs.length > 0 && (
                      <>
                        <div style={sectionLabel}>BCs de Deslocamento</div>
                        <div style={rowStyle}>
                          {fixedFaces.length > 0 && collapseLaterals(fixedFaces.map(b => b.face)).map((face, i) => (
                            <span key={`fix${i}`} style={badgeStyle(fixed.bg, fixed.fg)}>
                              <Lock size={10} /> {face}: fixa (engastada)
                            </span>
                          ))}
                          {rollerFaces.length > 0 && collapseLaterals(rollerFaces.map(b => b.face)).map((face, i) => (
                            <span key={`rol${i}`} style={badgeStyle(roller.bg, roller.fg)}>
                              <MoveHorizontal size={10} /> {face}: roller (confinamento)
                            </span>
                          ))}
                          {freeFaces.length > 0 && collapseLaterals(freeFaces).map((face, i) => (
                            <span key={`free${i}`} style={badgeStyle(compression.bg, compression.fg)}>
                              <MoveVertical size={10} /> {face}: livre (recalque)
                            </span>
                          ))}
                        </div>
                      </>
                    )}

                    {/* FLUID BCs */}
                    {(drainedFaces.length > 0 || sealedFaces.length > 0) && (
                      <>
                        <div style={sectionLabel}>BCs de Fluido</div>
                        <div style={rowStyle}>
                          {drainedFaces.length > 0 && collapseLaterals(drainedFaces.map(b => b.face)).map((face, i) => (
                            <span key={`dr${i}`} style={badgeStyle(drained.bg, drained.fg)}>
                              <Droplets size={10} /> {face}: drenada (p = 0, fluido sai)
                            </span>
                          ))}
                          {sealedFaces.length > 0 && collapseLaterals(sealedFaces.map(b => b.face)).map((face, i) => (
                            <span key={`sl${i}`} style={badgeStyle(sealed.bg, sealed.fg)}>
                              <Ban size={10} /> {face}: selada (impermeável)
                            </span>
                          ))}
                        </div>
                      </>
                    )}
                  </>
                );
              })()}
              {/* Time + mesh info */}
              <div style={{ marginTop: 8, fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--text-primary, #f0f0f2)', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Timer size={11} /> {simulation.solver_settings?.total_time}s</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Ruler size={11} /> {simulation.solver_settings?.time_steps} passos</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} title="Malha-alvo do solver de elementos finitos (FEniCSx), derivada do tamanho de elemento configurado. É o total que o FEM resolveria — não o que é renderizado neste viewer."><Hash size={11} /> {simulation.solver_settings?.mesh_elements?.toLocaleString() ?? '?'} elem. (alvo FEM)</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} title="Malha de visualização efetivamente exibida no navegador (solver analítico). É uma representação da geometria, não os elementos-alvo do FEM; os campos são 1-D na profundidade (uniformes em x,y)."><Eye size={11} /> {shownMesh.nodes.toLocaleString()} nós · {shownMesh.faces.toLocaleString()} faces (exibidos)</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Target size={11} /> tol={simulation.solver_settings?.convergence_tolerance?.toExponential(0)}</span>
              </div>
            </details>

            {/* Floating toggle buttons */}
            <div style={{
              position: 'absolute',
              top: 8,
              right: 8,
              zIndex: 10,
              display: 'flex',
              gap: 4,
            }}>
              <PanelToggle
                onClick={() => setProbesPanelOpen(v => !v)}
                title={probesPanelOpen ? 'Ocultar gráfico de sondas' : 'Mostrar gráfico de sondas'}
                style={{
                  background: probesPanelOpen ? 'var(--accent-primary, #2dd4bf)' : 'var(--bg-elevated, #0a0a0c)',
                  color: probesPanelOpen ? 'var(--bg-base, #000000)' : 'var(--text-secondary, #b0b0c0)',
                }}
              >
                <BarChart3 size={14} />
              </PanelToggle>
            </div>
          </div>

          {/* Timeline (48px) */}
          <div style={{
            height: 48,
            flexShrink: 0,
            borderTop: '1px solid var(--border-subtle, #0e0e12)',
            background: 'var(--bg-surface, #050506)',
          }}>
            <SafeBoundary name="Timeline">
              <TimelineScrubber
                timeSteps={timeSteps}
                currentStepIndex={currentStepIndex}
                isPlaying={isPlaying}
                playbackSpeed={playbackSpeed}
                solverSteps={simulation.solver_settings?.time_steps}
                totalTime={simulation.solver_settings?.total_time}
                onStepChange={handleStepChange}
                onPlayPause={handlePlayPause}
                onStepForward={handleStepForward}
                onStepBackward={handleStepBackward}
                onSpeedChange={handleSpeedChange}
              />
            </SafeBoundary>
          </div>
        </div>

        {/* ---- PROBE PANEL (360px, toggleable) ---- */}
        {probesPanelOpen && (
          <div style={{
            width: 360,
            flexShrink: 0,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            borderLeft: '1px solid var(--border-subtle, #0e0e12)',
            background: 'var(--bg-surface, #050506)',
          }}>
            {/* Probe header */}
            <div style={{
              height: 36,
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 8px 0 12px',
              borderBottom: '1px solid var(--border-subtle, #0e0e12)',
            }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary, #b0b0c0)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Análise de Sondas
              </span>
              {probeData && probeData.length > 0 && (
                <select
                  value={activeProbeId ?? ''}
                  onChange={e => setActiveProbeId(e.target.value)}
                  style={{
                    fontSize: 11,
                    padding: '2px 6px',
                    borderRadius: 4,
                    border: '1px solid var(--border-subtle, #0e0e12)',
                    background: 'var(--bg-elevated, #0a0a0c)',
                    color: 'var(--text-secondary, #b0b0c0)',
                  }}
                >
                  {probeData.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              )}
            </div>
            {/* Probe chart */}
            <div style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
              {probeError ? (
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  height: '100%', padding: 16,
                  color: 'var(--status-error, #f87171)',
                  fontFamily: 'var(--font-mono, monospace)', fontSize: 12,
                  textAlign: 'center', lineHeight: 1.6,
                }}>
                  <div>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>Erro ao carregar dados da sonda</div>
                    <div style={{ fontSize: 11, color: 'var(--text-tertiary, #707088)' }}>{probeError}</div>
                  </div>
                </div>
              ) : (
                <SafeBoundary name="Probe Chart">
                  <ProbeLineChart
                    probeData={activeProbe ?? probeData as never}
                    activeProbeId={activeProbeId}
                    activeField={probeField}
                    currentStepIndex={currentStepIndex}
                    onFieldChange={setProbeField}
                  />
                </SafeBoundary>
              )}
            </div>
          </div>
        )}

        {/* ---- RIGHT PANEL: Properties (260px, collapsible) ---- */}
        {rightPanelOpen && (
          <div style={{
            width: 260,
            flexShrink: 0,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            borderLeft: '1px solid var(--border-subtle, #0e0e12)',
            background: 'var(--bg-surface, #050506)',
          }}>
            {/* Properties header with collapse toggle */}
            <div style={{
              height: 36,
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 8px',
              borderBottom: '1px solid var(--border-subtle, #0e0e12)',
            }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary, #b0b0c0)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Propriedades
              </span>
              <PanelToggle onClick={() => setRightPanelOpen(false)} title="Recolher painel direito">
                <PanelRight size={14} />
              </PanelToggle>
            </div>
            <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
              <SafeBoundary name="Properties">
                <PropertiesPanel
                  simulation={simulation}
                  fieldMin={currentFieldMin}
                  fieldMax={currentFieldMax}
                  activeField={activeField}
                  maxDisplacement={maxDisplacement}
                  maxPressure={maxPressure}
                  maxVonMises={maxVonMises}
                />
              </SafeBoundary>
            </div>
          </div>
        )}

        {/* Right panel expand button (visible when collapsed) */}
        {!rightPanelOpen && (
          <div style={{
            width: 28,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'center',
            paddingTop: 8,
            background: 'var(--bg-surface, #050506)',
            borderLeft: '1px solid var(--border-subtle, #0e0e12)',
          }}>
            <PanelToggle onClick={() => setRightPanelOpen(true)} title="Expandir painel direito">
              <PanelRight size={14} />
            </PanelToggle>
          </div>
        )}
      </div>

      {/* ======== BOTTOM: Log Panel (collapsible 160px / 32px) ======== */}
      <div style={{
        height: bottomHeight,
        flexShrink: 0,
        overflow: 'hidden',
        borderTop: '1px solid var(--border-subtle, #0e0e12)',
        background: 'var(--bg-surface, #050506)',
        transition: 'height 0.2s ease',
        display: 'flex',
        flexDirection: 'column',
      }}>
        {/* Log header with toggle */}
        <div
          onClick={() => setBottomPanelCollapsed(v => !v)}
          style={{
            height: 32,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 12px',
            cursor: 'pointer',
            userSelect: 'none',
          }}
        >
          <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary, #b0b0c0)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Log de Saída
          </span>
          <PanelToggle
            onClick={() => { setBottomPanelCollapsed(v => !v); }}
            title={bottomPanelCollapsed ? 'Expandir painel de log' : 'Recolher painel de log'}
          >
            {bottomPanelCollapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </PanelToggle>
        </div>
        {/* Log content */}
        {!bottomPanelCollapsed && (
          <div style={{ flex: 1, overflow: 'hidden', minHeight: 0 }}>
            <SafeBoundary name="Log Panel">
              <LogPanel
                simulation={simulation}
                isCollapsed={bottomPanelCollapsed}
                onToggleCollapse={() => setBottomPanelCollapsed(v => !v)}
              />
            </SafeBoundary>
          </div>
        )}
      </div>
    </div>
    </ErrorBoundary>
  );
}
