'use client';

import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { ChevronDown, Wifi, WifiOff } from 'lucide-react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import type { Simulation } from '@/types/simulation';
import { useWebSocket } from '@/hooks/use-websocket';
import { getWsUrl } from '@/lib/api-client';
import type { WSMessage, LogEntryPayload } from '@/types/websocket';

interface LogPanelProps {
  simulation: Simulation;
  isCollapsed?: boolean;
  /** Sem manipulador não há como recolher — e então o botão não é desenhado. */
  onToggleCollapse?: () => void;
  /** Enable real-time log streaming via WebSocket (default false) */
  enableStreaming?: boolean;
}

type TabId = 'log' | 'convergence';

interface LogEntry {
  /** Vazio quando não há relógio MEDIDO para esta linha. */
  timestamp: string;
  message: string;
  level: 'info' | 'converged' | 'warning' | 'error';
}

const K_F = 2.2e9;
const K_S = 36e9;

/**
 * Resumo da execução a partir do que ela realmente guardou.
 *
 * Duas invenções saíram daqui: (1) o relógio — as linhas intermediárias
 * recebiam `created_at + 1s, +2s, ...`, horários que ninguém mediu; agora só
 * o início (`created_at`) e o fim (`completed_at`) têm carimbo, e o resto
 * não finge ter um. (2) "Coupled Biot equations solved" era escrito também
 * para execuções `analytical_terzaghi`, que não resolvem Biot 3-D acoplado,
 * mas consolidação confinada 1-D por coluna.
 */
function generateLogEntries(simulation: Simulation): LogEntry[] {
  const clock = (iso?: string) =>
    iso ? new Date(iso).toLocaleTimeString('en-US', { hour12: false }) : '';

  const s = (simulation.solver_settings ?? {}) as unknown as Record<string, number | string>;
  const steps = (s.time_steps as number) ?? 100;
  const elems = typeof s.mesh_elements === 'number' ? s.mesh_elements.toLocaleString() : '—';
  const analytical = s.solver_type === 'analytical_terzaghi';
  const solverType = analytical
    ? 'Terzaghi analytical (1-D confined consolidation)'
    : `${s.solver_type ?? 'direct'}`;

  return [
    { timestamp: clock(simulation.created_at), message: `Starting simulation: ${simulation.name}`, level: 'info' },
    { timestamp: '', message: 'Geometry and material properties loaded.', level: 'info' },
    { timestamp: '', message: `Target mesh: ${elems} elements; ${steps} time steps.`, level: 'info' },
    { timestamp: '', message: `Solver: ${solverType}.`, level: 'info' },
    {
      timestamp: '',
      message: analytical
        ? 'Confined 1-D consolidation evaluated per column (settlement + pore pressure).'
        : 'Coupled Biot equations solved (displacement + pressure).',
      level: 'info',
    },
    {
      timestamp: clock(simulation.completed_at),
      message: `Status: ${simulation.status}.`,
      level: simulation.status === 'completed' ? 'converged' : 'info',
    },
  ];
}

/** Real, deterministic consolidation decay (mid-depth normalized excess pore
 *  pressure and remaining settlement fraction) from the simulation's material —
 *  the analytical solver has no iterative residual, so this is the physical
 *  decay, not a fabricated residual curve. */
function generateConvergenceData(simulation: Simulation) {
  const m = (simulation.material_properties ?? {}) as unknown as Record<string, number>;
  const geo = (simulation.geometry_parameters ?? {}) as unknown as Record<string, number>;
  const solver = (simulation.solver_settings ?? {}) as unknown as Record<string, number>;
  const E = m.young_modulus ?? 14.4e9;
  const nu = m.poisson_ratio ?? 0.2;
  const k = m.permeability ?? 190e-15;
  const alpha = m.biot_coefficient ?? 0.79;
  const phi = m.porosity ?? 0.21;
  const muF = m.fluid_viscosity ?? 1e-3;
  const H = geo.height ?? 1;
  const totalTime = solver.total_time ?? 10;

  const G = E / (2 * (1 + nu));
  const lambda = (E * nu) / ((1 + nu) * (1 - 2 * nu));
  const Kv = lambda + 2 * G;
  const M = 1 / (phi / K_F + (alpha - phi) / K_S);
  const storage = (alpha * alpha) / Kv + 1 / M;
  const cv = k / (muF * storage);
  const Ms = Array.from({ length: 40 }, (_, n) => ((2 * n + 1) * Math.PI) / 2);

  const N = 20;
  const data = [];
  for (let i = 1; i <= N; i++) {
    const t = (i / N) * totalTime;
    const T = H > 0 ? (cv * t) / (H * H) : 0;
    let pNorm = 0;
    let uRem = 0;
    for (const Mn of Ms) {
      const e = Math.exp(-(Mn * Mn) * T);
      pNorm += (2 / Mn) * Math.sin(Mn * 0.5) * e;
      uRem += (2 / (Mn * Mn)) * e;
    }
    data.push({
      step: i,
      displacement: parseFloat(Math.max(uRem, 1e-12).toExponential(3)),
      pressure: parseFloat(Math.max(pNorm, 1e-12).toExponential(3)),
    });
  }
  return data;
}

/*
 * A aba "Console" saiu.
 *
 * Ela desenhava "Poroelasticity 3D Console v0.1.0 / Type 'help' for available
 * commands" com um cursor piscando — e não existia campo de entrada, nem
 * manipulador de teclado, nem comando algum do outro lado. Um terminal que
 * convida a digitar e não aceita nada é exatamente o mostrador que finge ser
 * instrumento que o DESIGN.md proíbe. Implementar um console de verdade é
 * produto novo, não conserto; até lá a aba não existe.
 */
const tabs: { id: TabId; label: string }[] = [
  { id: 'log', label: 'Solver Log' },
  { id: 'convergence', label: 'Consolidation' },
];

/**
 * Mensagem do canal de progresso → linha de log, ou `null` quando a mensagem
 * não descreve nada que valha uma linha (batimento, eco de ping).
 *
 * O painel assinava `/ws/simulations/{id}/logs`, canal que o backend NUNCA
 * declarou (`websocket.py` só publica `/progress`, `/fields` e
 * `/ws/notifications`): a conexão era recusada no handshake e o "Live
 * streaming" nunca chegava. Agora ele assina o canal que existe e traduz o
 * progresso medido — passo, tempo físico e resíduo — em linhas.
 */
export function toLogEntry(message: WSMessage): LogEntry | null {
  const clock = (iso?: string) =>
    iso ? new Date(iso).toLocaleTimeString('en-US', { hour12: false }) : '';

  if (message.type === 'log') {
    const payload = message.payload as LogEntryPayload;
    if (!payload?.message) return null;
    return {
      timestamp: clock(payload.timestamp),
      message: payload.message,
      level: payload.level ?? 'info',
    };
  }

  const payload = (message.payload ?? {}) as Record<string, unknown>;
  const step = payload.step;
  const totalSteps = payload.total_steps;
  if (typeof step !== 'number' || typeof totalSteps !== 'number') return null;

  const parts = [`Step ${step}/${totalSteps}`];
  if (typeof payload.time === 'number') parts.push(`t = ${payload.time.toFixed(4)} s`);
  if (typeof payload.residual === 'number') parts.push(`residual ${payload.residual.toExponential(2)}`);
  const status = typeof payload.status === 'string' ? payload.status.toLowerCase() : '';

  return {
    timestamp: clock(message.timestamp),
    message: parts.join(' · '),
    level: status === 'failed' ? 'error' : status === 'completed' ? 'converged' : 'info',
  };
}

export default function LogPanel({ simulation, isCollapsed = false, onToggleCollapse, enableStreaming = false }: LogPanelProps) {
  const [activeTab, setActiveTab] = useState<TabId>('log');
  const tabBarRef = useRef<HTMLDivElement>(null);
  const [underlineStyle, setUnderlineStyle] = useState({ left: 0, width: 0 });

  const logEntries = useMemo(() => generateLogEntries(simulation), [simulation]);
  const convergenceData = useMemo(() => generateConvergenceData(simulation), [simulation]);

  // ── Real-time log streaming ──
  const [streamedLogs, setStreamedLogs] = useState<LogEntry[]>([]);
  const streamLogRef = useRef<HTMLDivElement>(null);

  const wsBase = getWsUrl();
  const wsUrl = enableStreaming && simulation.status === 'running' && wsBase
    ? `${wsBase}/ws/simulations/${simulation.id}/progress`
    : null;

  const handleWsMessage = useCallback((message: WSMessage) => {
    const entry = toLogEntry(message);
    if (!entry) return;
    setStreamedLogs((prev) => [...prev.slice(-500), entry]); // Keep last 500 entries
  }, []);

  const { connectionState: logWsState } = useWebSocket({
    url: wsUrl,
    autoConnect: !!wsUrl,
    onMessage: handleWsMessage,
  });

  // Auto-scroll streamed logs
  useEffect(() => {
    if (streamLogRef.current) {
      streamLogRef.current.scrollTop = streamLogRef.current.scrollHeight;
    }
  }, [streamedLogs]);

  // Clear streamed logs when simulation changes
  useEffect(() => {
    setStreamedLogs([]);
  }, [simulation.id]);

  const displayLogs = streamedLogs.length > 0 ? streamedLogs : logEntries;
  const isStreamingActive = logWsState === 'connected' && streamedLogs.length > 0;

  /* Sliding underline measurement */
  useEffect(() => {
    if (!tabBarRef.current) return;
    const activeButton = tabBarRef.current.querySelector(
      `[data-tab="${activeTab}"]`
    ) as HTMLElement | null;
    if (activeButton) {
      const barRect = tabBarRef.current.getBoundingClientRect();
      const btnRect = activeButton.getBoundingClientRect();
      setUnderlineStyle({
        left: btnRect.left - barRect.left,
        width: btnRect.width,
      });
    }
  }, [activeTab]);

  const logLevelColor = (level: LogEntry['level']) => {
    switch (level) {
      case 'error':
        return 'var(--status-error)';
      case 'warning':
        return 'var(--status-warning)';
      default:
        return 'var(--text-secondary)';
    }
  };

  return (
    <div
      style={{
        background: 'var(--bg-surface)',
        borderTop: '1px solid var(--border-subtle)',
        height: isCollapsed ? 32 : 180,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        transition: 'height 250ms ease',
      }}
    >
      {/* Tab bar */}
      <div
        ref={tabBarRef}
        style={{
          display: 'flex',
          alignItems: 'center',
          height: 32,
          minHeight: 32,
          paddingLeft: 8,
          paddingRight: 4,
          position: 'relative',
        }}
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              data-tab={tab.id}
              onClick={() => setActiveTab(tab.id)}
              style={{
                background: 'none',
                border: 'none',
                borderBottom: 'none',
                color: isActive ? 'var(--text-primary)' : 'var(--text-tertiary)',
                fontSize: 12,
                fontWeight: 500,
                padding: '0 12px',
                height: 32,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                transition: 'color 150ms ease',
                position: 'relative',
              }}
              onMouseEnter={(e) => {
                if (!isActive) {
                  (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-secondary)';
                }
              }}
              onMouseLeave={(e) => {
                if (!isActive) {
                  (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-tertiary)';
                }
              }}
            >
              {tab.label}
            </button>
          );
        })}

        {/* Sliding underline */}
        <div
          style={{
            position: 'absolute',
            bottom: 0,
            left: underlineStyle.left,
            width: underlineStyle.width,
            height: 2,
            background: 'var(--accent-primary)',
            borderRadius: 1,
            transition: 'left 200ms ease, width 200ms ease',
            pointerEvents: 'none',
          }}
        />

        <div style={{ flex: 1 }} />

        {onToggleCollapse && <button
          onClick={onToggleCollapse}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--text-tertiary)',
            cursor: 'pointer',
            padding: 4,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            transform: isCollapsed ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 250ms ease',
          }}
          aria-label={isCollapsed ? 'Expand log panel' : 'Collapse log panel'}
        >
          <ChevronDown size={16} />
        </button>}
      </div>

      {/* Tab content */}
      {!isCollapsed && (
        <div style={{ flex: 1, overflow: 'hidden' }}>
          {activeTab === 'log' && (
            <div
              ref={streamLogRef}
              style={{
                height: '100%',
                overflowY: 'auto',
                padding: '4px 12px',
                fontFamily: 'var(--font-mono, monospace)',
                fontSize: 12,
                lineHeight: '18px',
                background: 'var(--bg-base)',
              }}
            >
              {enableStreaming && (
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  marginBottom: 4,
                  fontSize: 11,
                  color: 'var(--text-tertiary)',
                }}>
                  {logWsState === 'connected' ? (
                    <><Wifi size={11} style={{ color: '#30a46c' }} /> Live streaming</>
                  ) : logWsState === 'connecting' ? (
                    <><Wifi size={11} style={{ color: '#f5a623' }} /> Connecting...</>
                  ) : (
                    <><WifiOff size={11} /> Offline (showing cached logs)</>
                  )}
                </div>
              )}
              {displayLogs.map((entry, i) => (
                <div key={i} style={{ display: 'flex', gap: 8 }}>
                  {/* Sem relógio medido, não se desenha um par de colchetes
                      vazio nem um horário inventado. */}
                  {entry.timestamp && (
                    <span style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}>
                      [{entry.timestamp}]
                    </span>
                  )}
                  <span style={{ color: logLevelColor(entry.level) }}>
                    {entry.message}
                  </span>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'convergence' && (
            <div style={{ height: '100%', padding: '4px 8px 0 0' }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={convergenceData}
                  margin={{ top: 4, right: 16, bottom: 4, left: 8 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--border-subtle)"
                  />
                  <XAxis
                    dataKey="step"
                    tick={{
                      fill: 'var(--text-tertiary)',
                      fontSize: 11,
                      fontFamily: 'var(--font-mono, monospace)',
                    }}
                    axisLine={{ stroke: 'var(--border-subtle)' }}
                    tickLine={{ stroke: 'var(--border-subtle)' }}
                    label={{
                      value: 'Step',
                      position: 'insideBottomRight',
                      offset: -2,
                      fill: 'var(--text-tertiary)',
                      fontSize: 11,
                      fontFamily: 'var(--font-mono, monospace)',
                    }}
                  />
                  <YAxis
                    scale="log"
                    domain={['auto', 'auto']}
                    tick={{
                      fill: 'var(--text-tertiary)',
                      fontSize: 11,
                      fontFamily: 'var(--font-mono, monospace)',
                    }}
                    axisLine={{ stroke: 'var(--border-subtle)' }}
                    tickLine={{ stroke: 'var(--border-subtle)' }}
                    tickFormatter={(v: number) => v.toExponential(0)}
                    label={{
                      value: 'Decay (norm.)',
                      angle: -90,
                      position: 'insideLeft',
                      offset: 10,
                      fill: 'var(--text-tertiary)',
                      fontSize: 11,
                      fontFamily: 'var(--font-mono, monospace)',
                    }}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 6,
                      fontSize: 11,
                      fontFamily: 'var(--font-mono, monospace)',
                      color: 'var(--text-primary)',
                    }}
                    formatter={(value: string | number | (string | number)[], name: string) => [
                      typeof value === 'number' ? value.toExponential(2) : String(value),
                      name === 'displacement' ? 'Remaining disp.' : 'Pressure (norm.)',
                    ]}
                    labelFormatter={(label: string | number) => `Step ${label}`}
                  />
                  <Line
                    type="monotone"
                    dataKey="displacement"
                    stroke="var(--accent-primary)"
                    strokeWidth={1.5}
                    dot={false}
                    name="displacement"
                  />
                  <Line
                    type="monotone"
                    dataKey="pressure"
                    stroke="#30a46c"
                    strokeWidth={1.5}
                    dot={false}
                    name="pressure"
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

        </div>
      )}
    </div>
  );
}
