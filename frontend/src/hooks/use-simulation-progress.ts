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

  // Use individual selectors to avoid re-renders when unrelated state changes.
  // Actions are stable references from Zustand — they never change.
  const updateProgress = useSimulationProgressStore((s) => s.updateProgress);
  const setConnectionState = useSimulationProgressStore((s) => s.setConnectionState);
  const progressData = useSimulationProgressStore((s) =>
    simulationId ? s.progress[simulationId] ?? null : null
  );

  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isPollingRef = useRef(false);
  const wsFailCountRef = useRef(0);

  // Stable callback refs — avoids re-creating callbacks when parent re-renders
  const onProgressRef = useRef(onProgress);
  const onCompleteRef = useRef(onComplete);
  const onErrorRef = useRef(onError);
  onProgressRef.current = onProgress;
  onCompleteRef.current = onComplete;
  onErrorRef.current = onError;

  // Keep simulationId in a ref so startPolling/handleWsError always see the latest value
  const simulationIdRef = useRef(simulationId);
  simulationIdRef.current = simulationId;

  // Keep store actions in refs for stable access from callbacks
  const updateProgressRef = useRef(updateProgress);
  updateProgressRef.current = updateProgress;

  const wsBase = getWsUrl();
  const wsUrl =
    simulationId && enabled && wsBase
      ? `${wsBase}/ws/simulations/${simulationId}/progress`
      : null;

  const handleMessage = useCallback(
    (message: WSMessage) => {
      const currentSimId = simulationIdRef.current;
      if (!currentSimId) return;

      if (message.type === "progress") {
        const payload = message.payload as ProgressPayload;
        updateProgressRef.current(currentSimId, payload);
        onProgressRef.current?.(payload);

        if (payload.progress >= 100) {
          onCompleteRef.current?.(payload);
        }
      } else if (message.type === "error") {
        const payload = message.payload as { message: string };
        onErrorRef.current?.(payload.message);
      }
    },
    [] // Stable — uses refs for all dependencies
  );

  // ── HTTP polling fallback ──

  const stopPolling = useCallback(() => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
    isPollingRef.current = false;
  }, []);

  const startPolling = useCallback(() => {
    const currentSimId = simulationIdRef.current;
    if (isPollingRef.current || !currentSimId) return;
    isPollingRef.current = true;

    const poll = async () => {
      const simId = simulationIdRef.current;
      if (!simId) {
        stopPolling();
        return;
      }

      try {
        const res = await fetch(`/api/v1/solver/status/${simId}`);
        if (!res.ok) return;
        const data = await res.json();

        const payload: ProgressPayload = {
          simulation_id: simId,
          step: data.step ?? 0,
          total_steps: data.total_steps ?? 0,
          time: data.time ?? 0,
          progress: data.progress ?? 0,
          elapsed: data.elapsed ?? 0,
          convergence_residual: data.convergence_residual,
          message: data.message,
        };

        updateProgressRef.current(simId, payload);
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
  }, [stopPolling]); // Stable — uses refs for simulationId and store actions

  const handleWsError = useCallback(() => {
    wsFailCountRef.current += 1;
    // After 3 WebSocket failures, fall back to polling
    if (wsFailCountRef.current >= 3 && !isPollingRef.current) {
      startPolling();
    }
  }, [startPolling]);

  const { connectionState } = useWebSocket({
    url: wsUrl,
    autoConnect: !!wsUrl,
    onMessage: handleMessage,
    onError: handleWsError,
    onOpen: () => {
      // WebSocket connected, stop polling if active
      wsFailCountRef.current = 0;
      stopPolling();
    },
  });

  // Track connection state in store
  useEffect(() => {
    if (simulationId) {
      setConnectionState(simulationId, connectionState);
    }
  }, [simulationId, connectionState, setConnectionState]);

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

  return {
    progress: progressData,
    connectionState,
    isPolling: isPollingRef.current,
  };
}
