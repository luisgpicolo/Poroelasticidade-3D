"use client";

import React, {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  ConnectionState,
  WSMessage,
  NotificationPayload,
} from "@/types/websocket";
import { useNotificationStore } from "@/lib/stores/notification-store";
import { getWsUrl } from "@/lib/api-client";

/* ── Context shape ── */

interface WebSocketContextValue {
  /** Connection state of the global notification WebSocket */
  notificationConnectionState: ConnectionState;
  /** Send a message on the notification WebSocket */
  sendNotificationMessage: (msg: WSMessage) => void;
  /** Build a per-simulation WebSocket URL (returns null if WS unavailable) */
  getSimulationWsUrl: (simulationId: string, channel: "progress" | "fields") => string | null;
}

const WebSocketContext = createContext<WebSocketContextValue | null>(null);

/** Default no-op context value for when WebSocket is unavailable */
const FALLBACK_CONTEXT: WebSocketContextValue = {
  notificationConnectionState: "disconnected",
  sendNotificationMessage: () => {},
  getSimulationWsUrl: () => null,
};

export function useWebSocketContext(): WebSocketContextValue {
  const ctx = useContext(WebSocketContext);
  // Return a safe fallback instead of throwing — allows components to render
  // without a WebSocket provider (e.g. on Vercel with no WS backend).
  return ctx ?? FALLBACK_CONTEXT;
}

/* ── Provider ── */

interface WebSocketProviderProps {
  children: ReactNode;
  /** Override the WS base URL (defaults to env / auto-detect) */
  wsBaseUrl?: string;
}

/**
 * Provides a shared WebSocket connection for global notifications
 * and helpers for per-simulation connections (progress/fields).
 *
 * Injects auth token from localStorage on connection.
 */
export function WebSocketProvider({
  children,
  wsBaseUrl,
}: WebSocketProviderProps) {
  const baseUrl = wsBaseUrl || getWsUrl();
  const [connState, setConnState] = useState<ConnectionState>("disconnected");
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);
  const mountedRef = useRef(true);
  const store = useNotificationStore();

  const clearTimers = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const connectNotifications = useCallback(() => {
    if (!mountedRef.current) return;

    // No WebSocket URL configured — stay disconnected silently (e.g. Vercel deployment)
    if (!baseUrl) {
      setConnState("disconnected");
      return;
    }

    const url = `${baseUrl}/ws/notifications`;
    setConnState("connecting");

    try {
      // Inject auth token as query param
      let wsUrl = url;
      if (typeof window !== "undefined") {
        const token = localStorage.getItem("auth_token");
        if (token) {
          const separator = url.includes("?") ? "&" : "?";
          wsUrl = `${url}${separator}token=${encodeURIComponent(token)}`;
        }
      }

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!mountedRef.current) return;
        reconnectAttemptRef.current = 0;
        setConnState("connected");
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current) return;
        try {
          const msg: WSMessage = JSON.parse(event.data);
          if (msg.type === "notification") {
            const payload = msg.payload as NotificationPayload;
            store.addNotification({
              ...payload,
              id: payload.id || crypto.randomUUID(),
              timestamp: payload.timestamp || new Date().toISOString(),
              read: false,
            });
          }
        } catch {
          // Non-JSON message, ignore
        }
      };

      ws.onclose = () => {
        if (!mountedRef.current) return;
        setConnState("disconnected");
        // Auto-reconnect with exponential backoff
        const delay = Math.min(
          1_000 * Math.pow(2, reconnectAttemptRef.current),
          30_000
        );
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = setTimeout(() => {
          if (mountedRef.current) connectNotifications();
        }, delay);
      };

      ws.onerror = () => {
        if (!mountedRef.current) return;
        setConnState("error");
      };
    } catch {
      setConnState("error");
    }
  }, [baseUrl, store]);

  useEffect(() => {
    mountedRef.current = true;
    connectNotifications();
    return () => {
      mountedRef.current = false;
      clearTimers();
      if (wsRef.current) {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onclose = null;
        wsRef.current.onerror = null;
        wsRef.current.close(1000, "Provider unmount");
        wsRef.current = null;
      }
    };
  }, [connectNotifications, clearTimers]);

  const sendNotificationMessage = useCallback((msg: WSMessage) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  const getSimulationWsUrl = useCallback(
    (simulationId: string, channel: "progress" | "fields"): string | null => {
      if (!baseUrl) return null;
      let url = `${baseUrl}/ws/simulations/${simulationId}/${channel}`;
      // Inject auth token
      if (typeof window !== "undefined") {
        const token = localStorage.getItem("auth_token");
        if (token) {
          url += `?token=${encodeURIComponent(token)}`;
        }
      }
      return url;
    },
    [baseUrl]
  );

  const value: WebSocketContextValue = {
    notificationConnectionState: connState,
    sendNotificationMessage,
    getSimulationWsUrl,
  };

  return (
    <WebSocketContext.Provider value={value}>
      {children}
    </WebSocketContext.Provider>
  );
}
