/** WebSocket connection states */
export type ConnectionState = "connecting" | "connected" | "disconnected" | "error";

/** Base WebSocket message envelope */
export interface WSMessage<T = unknown> {
  type: string;
  payload: T;
  timestamp?: string;
}

/** Progress update payload from backend */
export interface ProgressPayload {
  simulation_id: string;
  step: number;
  total_steps: number;
  time: number;
  progress: number;
  convergence_residual?: number;
  elapsed: number;
  message?: string;
}

/** Field data payload from backend (per timestep) */
export interface FieldPayload {
  simulation_id: string;
  timestep: number;
  time: number;
  fields: {
    displacement?: number[];
    pressure?: number[];
    von_mises?: number[];
  };
}

/** Notification types */
export type NotificationType =
  | "simulation_complete"
  | "simulation_error"
  | "model_trained"
  | "info"
  | "warning";

/** Notification payload */
export interface NotificationPayload {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  simulation_id?: string;
  model_id?: string;
  timestamp: string;
  read: boolean;
}

/** Log entry streamed via WebSocket */
export interface LogEntryPayload {
  simulation_id: string;
  level: "info" | "warning" | "error" | "converged";
  message: string;
  timestamp: string;
}

/** Options for the useWebSocket hook */
export interface UseWebSocketOptions {
  /** URL to connect to */
  url: string | null;
  /** Whether to auto-connect on mount (default true) */
  autoConnect?: boolean;
  /** Reconnect on disconnect (default true) */
  reconnect?: boolean;
  /** Maximum reconnect attempts (default Infinity) */
  maxReconnectAttempts?: number;
  /** Heartbeat interval in ms (default 30000) */
  heartbeatInterval?: number;
  /** Protocols for the WebSocket */
  protocols?: string | string[];
  /** Called when the connection opens */
  onOpen?: (event: Event) => void;
  /** Called on each incoming message */
  onMessage?: (message: WSMessage) => void;
  /** Called when connection closes */
  onClose?: (event: CloseEvent) => void;
  /** Called on errors */
  onError?: (event: Event) => void;
}

/** Return type of useWebSocket */
export interface UseWebSocketReturn {
  /** Current connection state */
  connectionState: ConnectionState;
  /** Send a typed message; queued if offline */
  sendMessage: (message: WSMessage) => void;
  /** Manually connect */
  connect: () => void;
  /** Manually disconnect (no auto-reconnect) */
  disconnect: () => void;
  /** Last received message */
  lastMessage: WSMessage | null;
}
