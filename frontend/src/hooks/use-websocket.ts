"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ConnectionState,
  WSMessage,
  UseWebSocketOptions,
  UseWebSocketReturn,
} from "@/types/websocket";

const MIN_RECONNECT_DELAY = 1_000;
const MAX_RECONNECT_DELAY = 30_000;

/**
 * Generic WebSocket hook with auto-reconnect, heartbeat, and message queue.
 *
 * Reconnect uses exponential backoff: 1s -> 2s -> 4s -> 8s -> ... -> 30s max.
 * Messages sent while disconnected are queued and flushed on reconnect.
 */
export function useWebSocket(options: UseWebSocketOptions): UseWebSocketReturn {
  const {
    url,
    autoConnect = true,
    reconnect = true,
    maxReconnectAttempts = Infinity,
    heartbeatInterval = 30_000,
    protocols,
    onOpen,
    onMessage,
    onClose,
    onError,
  } = options;

  const [connectionState, setConnectionState] = useState<ConnectionState>("disconnected");
  const [lastMessage, setLastMessage] = useState<WSMessage | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const messageQueueRef = useRef<WSMessage[]>([]);
  const manualCloseRef = useRef(false);
  const mountedRef = useRef(true);

  // Keep callback refs stable
  const onOpenRef = useRef(onOpen);
  const onMessageRef = useRef(onMessage);
  const onCloseRef = useRef(onClose);
  const onErrorRef = useRef(onError);
  onOpenRef.current = onOpen;
  onMessageRef.current = onMessage;
  onCloseRef.current = onClose;
  onErrorRef.current = onError;

  const clearTimers = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (heartbeatTimerRef.current) {
      clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
  }, []);

  const startHeartbeat = useCallback(() => {
    if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
    heartbeatTimerRef.current = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "ping", payload: {} }));
      }
    }, heartbeatInterval);
  }, [heartbeatInterval]);

  const flushQueue = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    while (messageQueueRef.current.length > 0) {
      const msg = messageQueueRef.current.shift()!;
      ws.send(JSON.stringify(msg));
    }
  }, []);

  // Ref to break circular dependency: scheduleReconnect -> connectWs -> scheduleReconnect
  const connectWsRef = useRef<() => void>(() => {});

  const scheduleReconnect = useCallback(() => {
    if (!reconnect || manualCloseRef.current) return;
    if (reconnectAttemptRef.current >= maxReconnectAttempts) return;

    const delay = Math.min(
      MIN_RECONNECT_DELAY * Math.pow(2, reconnectAttemptRef.current),
      MAX_RECONNECT_DELAY
    );
    reconnectAttemptRef.current += 1;

    if (mountedRef.current) {
      setConnectionState("connecting");
    }

    reconnectTimerRef.current = setTimeout(() => {
      if (mountedRef.current) {
        connectWsRef.current();
      }
    }, delay);
  }, [reconnect, maxReconnectAttempts]);

  const connectWs = useCallback(() => {
    if (!url) {
      // No URL provided — stay disconnected silently (e.g. no WS backend on Vercel)
      setConnectionState("disconnected");
      return;
    }

    // Close any existing connection
    if (wsRef.current) {
      wsRef.current.onopen = null;
      wsRef.current.onmessage = null;
      wsRef.current.onclose = null;
      wsRef.current.onerror = null;
      if (
        wsRef.current.readyState === WebSocket.OPEN ||
        wsRef.current.readyState === WebSocket.CONNECTING
      ) {
        wsRef.current.close();
      }
    }

    manualCloseRef.current = false;
    setConnectionState("connecting");

    try {
      const ws = protocols ? new WebSocket(url, protocols) : new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = (event) => {
        if (!mountedRef.current) return;
        reconnectAttemptRef.current = 0;
        setConnectionState("connected");
        startHeartbeat();
        flushQueue();
        onOpenRef.current?.(event);
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current) return;
        try {
          const parsed: WSMessage = JSON.parse(event.data);
          // Ignore pong messages
          if (parsed.type === "pong") return;
          setLastMessage(parsed);
          onMessageRef.current?.(parsed);
        } catch {
          // Non-JSON message, wrap it
          const fallback: WSMessage<string> = {
            type: "raw",
            payload: event.data,
          };
          setLastMessage(fallback);
          onMessageRef.current?.(fallback);
        }
      };

      ws.onclose = (event) => {
        clearTimers();
        if (!mountedRef.current) return;
        setConnectionState("disconnected");
        onCloseRef.current?.(event);
        if (!manualCloseRef.current) {
          scheduleReconnect();
        }
      };

      ws.onerror = (event) => {
        if (!mountedRef.current) return;
        setConnectionState("error");
        onErrorRef.current?.(event);
      };
    } catch {
      setConnectionState("error");
      scheduleReconnect();
    }
  }, [url, protocols, startHeartbeat, flushQueue, clearTimers, scheduleReconnect]);

  // Keep ref in sync so scheduleReconnect always calls the latest connectWs
  connectWsRef.current = connectWs;

  const sendMessage = useCallback((message: WSMessage) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(message));
    } else {
      // Queue for later
      messageQueueRef.current.push(message);
    }
  }, []);

  const connect = useCallback(() => {
    reconnectAttemptRef.current = 0;
    connectWs();
  }, [connectWs]);

  const disconnect = useCallback(() => {
    manualCloseRef.current = true;
    clearTimers();
    if (wsRef.current) {
      wsRef.current.close(1000, "Client disconnect");
      wsRef.current = null;
    }
    setConnectionState("disconnected");
  }, [clearTimers]);

  // Auto-connect on mount / URL change
  useEffect(() => {
    mountedRef.current = true;
    if (autoConnect && url) {
      connectWs();
    }
    return () => {
      mountedRef.current = false;
      clearTimers();
      if (wsRef.current) {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onclose = null;
        wsRef.current.onerror = null;
        wsRef.current.close(1000, "Unmount");
        wsRef.current = null;
      }
    };
  }, [url, autoConnect]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    connectionState,
    sendMessage,
    connect,
    disconnect,
    lastMessage,
  };
}
