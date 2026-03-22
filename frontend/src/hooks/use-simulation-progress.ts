"use client";

import { useCallback, useEffect, useRef } from "react";
import { useWebSocket } from "./use-websocket";
import { useSimulationProgressStore } from "@/lib/stores/simulation-progress-store";
import { getWsUrl } from "@/lib/api-client";
import type {
  ConnectionState,
  WSMessage,
  ProgressPayload,
} from "@/types/websocket";

const POLLING_INTERVAL = 2_000;

interface UseSimulationProgressOptions {
  /** Simulation ID to track */
  simulationId: string | null;
  /** Whether to enable tracking (default true) */
  enabled?: boolean;
  /** Called on each progress update */
  onProgress?: (data: ProgressPayload) => void;
  /** Called when simulation completes */
  onComplete?: (data: ProgressPayload) => void;
  /** Called on simulation error */
  onError?: (message: string) => void;
}

interface UseSimulationProgressReturn {
  /** Current progress data */
  progress: ProgressPayload | null;
  /** WebSocket connection state */
  connectionState: ConnectionState;
  /** Whether using fallback HTTP polling */
  isPolling: boolean;
}

/**
 * Hook for real-time simulation progress via WebSocket,
 * with automatic fallback to HTTP polling if WebSocket fails.
 */
export function useSimulationProgress(
  options: UseSimulationProgressOptions
): UseSimulationProgressReturn {
  const { simulationId, enabled = true, onProgress, onComplete, onError } = options;

  const store = useSimulationProgressStore();
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isPollingRef = useRef(false);
  const wsFailCountRef = useRef(0);

  // Stable callback refs
  const onProgressRef = useRef(onProgress);
  const onCompleteRef = useRef(onComplete);
  const onErrorRef = useRef(onError);
  onProgressRef.current = onProgress;
  onCompleteRef.current = onComplete;
  onErrorRef.current = onError;

  const wsBase = getWsUrl();
  const wsUrl =
    simulationId && enabled && wsBase
      ? `${wsBase}/ws/simulations/${simulationId}/progress`
      : null;

  const handleMessage = useCallback(
    (message: WSMessage) => {
      if (!simulationId) return;

      if (message.type === "progress") {
        const payload = message.payload as ProgressPayload;
        store.updateProgress(simulationId, payload);
        onProgressRef.current?.(payload);

        if (payload.progress >= 100) {
          onCompleteRef.current?.(payload);
        }
      } else if (message.type === "error") {
        const payload = message.payload as { message: string };
        onErrorRef.current?.(payload.message);
      }
    },
    [simulationId, store]
  );

  const handleWsError = useCallback(() => {
    wsFailCountRef.current += 1;
    // After 3 WebSocket failures, fall back to polling
    if (wsFailCountRef.current >= 3 && !isPollingRef.current) {
      startPolling(); // eslint-disable-line @typescript-eslint/no-use-before-define
    }
  }, []); // startPolling stabilized via ref

  const { connectionState, disconnect } = useWebSocket({
    url: wsUrl,
    autoConnect: !!wsUrl,
    onMessage: handleMessage,
    onError: handleWsError,
    onOpen: () => {
      // WebSocket connected, stop polling if active
      wsFailCountRef.current = 0;
      stopPolling(); // eslint-disable-line @typescript-eslint/no-use-before-define
    },
  });

  // Track connection state in store
  useEffect(() => {
    if (simulationId) {
      store.setConnectionState(simulationId, connectionState);
    }
  }, [simulationId, connectionState, store]);

  // ── HTTP polling fallback ──

  const stopPolling = useCallback(() => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
    isPollingRef.current = false;
  }, []);

  const startPolling = useCallback(() => {
    if (isPollingRef.current || !simulationId) return;
    isPollingRef.current = true;

    const poll = async () => {
      try {
        const res = await fetch(`/api/v1/solver/status/${simulationId}`);
        if (!res.ok) return;
        const data = await res.json();

        const payload: ProgressPayload = {
          simulation_id: simulationId,
          step: data.step ?? 0,
          total_steps: data.total_steps ?? 0,
          time: data.time ?? 0,
          progress: data.progress ?? 0,
          elapsed: data.elapsed ?? 0,
          convergence_residual: data.convergence_residual,
          message: data.message,
        };

        store.updateProgress(simulationId, payload);
        onProgressRef.current?.(payload);

        if (data.status === "completed") {
          onCompleteRef.current?.(payload);
          stopPolling();
        } else if (data.status === "error") {
          onErrorRef.current?.(data.error || "Simulation error");
          stopPolling();
        }
      } catch {
        // Polling error, keep trying
      }
    };

    poll();
    pollingRef.current = setInterval(poll, POLLING_INTERVAL);
  }, [simulationId, store, stopPolling]);

  // If no WebSocket URL is available, start polling immediately as primary
  useEffect(() => {
    if (!wsBase && simulationId && enabled) {
      startPolling();
    }
  }, [wsBase, simulationId, enabled, startPolling]);

  // Cleanup on unmount or simulation change
  useEffect(() => {
    return () => {
      stopPolling();
    };
  }, [simulationId, stopPolling]);

  const progress = simulationId ? store.progress[simulationId] ?? null : null;

  return {
    progress,
    connectionState,
    isPolling: isPollingRef.current,
  };
}
