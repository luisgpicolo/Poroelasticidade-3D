"use client";

import type { ConnectionState } from "@/types/websocket";

interface ConnectionStatusProps {
  /** Current connection state */
  state: ConnectionState;
  /** Label to display (optional) */
  label?: string;
  /** Size of the indicator dot in px (default 8) */
  size?: number;
  /** Whether to show the text label (default true) */
  showLabel?: boolean;
}

const STATE_CONFIG: Record<
  ConnectionState,
  { color: string; label: string; pulse: boolean }
> = {
  connected: {
    color: "var(--status-success)",
    label: "Conectado",
    pulse: false,
  },
  connecting: {
    color: "var(--status-warning)",
    label: "Reconectando…",
    pulse: true,
  },
  disconnected: {
    color: "var(--status-error)",
    label: "Desconectado",
    pulse: false,
  },
  error: {
    color: "var(--status-error)",
    label: "Connection error",
    pulse: false,
  },
};

/**
 * WebSocket connection status indicator.
 * Green dot = connected, yellow pulsing = reconnecting, red = disconnected/error.
 */
export function ConnectionStatus({
  state,
  label,
  size = 8,
  showLabel = true,
}: ConnectionStatusProps) {
  const config = STATE_CONFIG[state] ?? STATE_CONFIG.disconnected;
  const displayLabel = label ?? config.label;

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        fontSize: 12,
        color: "var(--text-secondary)",
        fontFamily: "var(--font-sans)",
      }}
      title={displayLabel}
    >
      <span
        style={{
          display: "inline-block",
          width: size,
          height: size,
          borderRadius: "50%",
          backgroundColor: config.color,
          flexShrink: 0,
          animation: config.pulse ? "wsStatusPulse 1.5s ease-in-out infinite" : "none",
        }}
      />
      {showLabel && (
        <span style={{ whiteSpace: "nowrap" }}>{displayLabel}</span>
      )}
      <style>{`
        @keyframes wsStatusPulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.4; }
        }
      `}</style>
    </div>
  );
}
