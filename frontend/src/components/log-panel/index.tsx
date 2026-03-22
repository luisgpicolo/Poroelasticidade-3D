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
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts';
import type { Simulation } from '@/types/simulation';
import { useWebSocket } from '@/hooks/use-websocket';
import { getWsUrl } from '@/lib/api-client';
import type { WSMessage, LogEntryPayload, ConnectionState } from '@/types/websocket';

interface LogPanelProps {
  simulation: Simulation;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  /** Enable real-time log streaming via WebSocket (default false) */
  enableStreaming?: boolean;
}

type TabId = 'log' | 'convergence' | 'console';

interface LogEntry {
  timestamp: string;
  message: string;
  level: 'info' | 'converged' | 'warning' | 'error';
}

function generateLogEntries(simulation: Simulation): LogEntry[] {
  const base = new Date(simulation.created_at);
  const fmt = (offsetSec: number) => {
    const d = new Date(base.getTime() + offsetSec * 1000);
    return d.toLocaleTimeString('en-US', { hour12: false });
  };

  const totalSteps = simulation.solver_settings.time_steps || 100;
  const name = simulation.name;

  return [
    { timestamp: fmt(0), message: `Starting simulation: ${name}`, level: 'info' },
    { timestamp: fmt(1), message: 'Loading geometry and material properties...', level: 'info' },
    { timestamp: fmt(2), message: 'Mesh generated: 216 nodes, 750 elements', level: 'info' },
    { timestamp: fmt(3), message: 'Assembling global stiffness matrix...', level: 'info' },
    { timestamp: fmt(5), message: `Time step 1/${totalSteps} — converged in 4 iterations (residual: 2.3e-6)`, level: 'converged' },
    { timestamp: fmt(8), message: `Time step 2/${totalSteps} — converged in 3 iterations (residual: 1.8e-6)`, level: 'converged' },
    { timestamp: fmt(11), message: `Time step 3/${totalSteps} — converged in 5 iterations (residual: 4.1e-7)`, level: 'converged' },
    { timestamp: fmt(14), message: 'Warning: Slow convergence detected at element 142', level: 'warning' },
    { timestamp: fmt(17), message: `Time step 4/${totalSteps} — converged in 7 iterations (residual: 9.5e-7)`, level: 'converged' },
    { timestamp: fmt(20), message: `Time step 5/${totalSteps} — converged in 3 iterations (residual: 5.2e-8)`, level: 'converged' },
    { timestamp: fmt(23), message: 'Checkpoint saved: results_step_5.h5', level: 'info' },
  ];
}

function generateConvergenceData() {
  const data = [];
  for (let i = 1; i <= 20; i++) {
    const dispResidual = 1e-3 * Math.exp(-0.6 * i) + 1e-8 * (1 + Math.random());
    const presResidual = 2e-3 * Math.exp(-0.55 * i) + 5e-9 * (1 + Math.random());
    data.push({
      step: i,
      displacement: parseFloat(dispResidual.toExponential(2)),
      pressure: parseFloat(presResidual.toExponential(2)),
    });
  }
  return data;
}

const tabs: { id: TabId; label: string }[] = [
  { id: 'log', label: 'Solver Log' },
  { id: 'convergence', label: 'Convergence' },
  { id: 'console', label: 'Console' },
];

export default function LogPanel({ simulation, isCollapsed, onToggleCollapse, enableStreaming = false }: LogPanelProps) {
  const [activeTab, setActiveTab] = useState<TabId>('log');
  const tabBarRef = useRef<HTMLDivElement>(null);
  const [underlineStyle, setUnderlineStyle] = useState({ left: 0, width: 0 });

  const logEntries = useMemo(() => generateLogEntries(simulation), [simulation]);
  const convergenceData = useMemo(() => generateConvergenceData(), []);

  // ── Real-time log streaming ──
  const [streamedLogs, setStreamedLogs] = useState<LogEntry[]>([]);
  const streamLogRef = useRef<HTMLDivElement>(null);

  const wsBase = getWsUrl();
  const wsUrl = enableStreaming && simulation.status === 'running' && wsBase
    ? `${wsBase}/ws/simulations/${simulation.id}/logs`
    : null;

  const handleWsMessage = useCallback((message: WSMessage) => {
    if (message.type === 'log') {
      const payload = message.payload as LogEntryPayload;
      setStreamedLogs((prev) => {
        const entry: LogEntry = {
          timestamp: new Date(payload.timestamp).toLocaleTimeString('en-US', { hour12: false }),
          message: payload.message,
          level: payload.level,
        };
        return [...prev.slice(-500), entry]; // Keep last 500 entries
      });
    }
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

        <button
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
        </button>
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
                  <span style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}>
                    [{entry.timestamp}]
                  </span>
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
                      value: 'Residual',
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
                      name === 'displacement' ? 'Displacement' : 'Pressure',
                    ]}
                    labelFormatter={(label: string | number) => `Step ${label}`}
                  />
                  <ReferenceLine
                    y={1e-6}
                    stroke="var(--text-tertiary)"
                    strokeDasharray="6 3"
                    label={{
                      value: 'tol = 1e-6',
                      position: 'right',
                      fill: 'var(--text-tertiary)',
                      fontSize: 10,
                    }}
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

          {activeTab === 'console' && (
            <div
              style={{
                height: '100%',
                background: 'var(--bg-base)',
                padding: '8px 12px',
                fontFamily: 'var(--font-mono, monospace)',
                fontSize: 12,
                lineHeight: '20px',
                overflowY: 'auto',
                color: 'var(--accent-primary)',
              }}
            >
              <div>Poroelasticidade 3D Console v0.1.0</div>
              <div>Type &apos;help&apos; for available commands</div>
              <div style={{ marginTop: 8, display: 'flex', alignItems: 'center' }}>
                <span>&gt;&nbsp;</span>
                <span
                  style={{
                    display: 'inline-block',
                    width: 7,
                    height: 14,
                    background: 'var(--accent-primary)',
                    animation: 'logPanelBlink 1s step-end infinite',
                  }}
                />
              </div>
              <style>{`
                @keyframes logPanelBlink {
                  0%, 100% { opacity: 1; }
                  50% { opacity: 0; }
                }
              `}</style>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
