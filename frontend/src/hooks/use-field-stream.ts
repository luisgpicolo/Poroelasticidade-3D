"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useWebSocket } from "./use-websocket";
import { getWsUrl } from "@/lib/api-client";
import type { ConnectionState, WSMessage, FieldPayload } from "@/types/websocket";

/** Maximum frames per second for viewport updates */
const MAX_FPS = 5;
const FRAME_INTERVAL = 1_000 / MAX_FPS;

interface UseFieldStreamOptions {
  /** Simulation ID */
  simulationId: string | null;
  /** Whether to enable streaming (default true) */
  enabled?: boolean;
  /** Called when a new field frame is ready for rendering */
  onFrame?: (data: FieldPayload) => void;
  /** Max buffer size before dropping oldest frames (default 30) */
  maxBufferSize?: number;
}

interface UseFieldStreamReturn {
  /** Current field data being displayed */
  currentFrame: FieldPayload | null;
  /** Number of buffered frames awaiting display */
  bufferSize: number;
  /** WebSocket connection state */
  connectionState: ConnectionState;
  /** Pause streaming (keeps connection, stops frame delivery) */
  pause: () => void;
  /** Resume streaming */
  resume: () => void;
  /** Whether streaming is paused */
  isPaused: boolean;
}

/**
 * Hook for streaming field data (displacement, pressure, von_mises)
 * per timestep from the backend via WebSocket.
 *
 * Buffers incoming data and throttles delivery to max 5fps
 * for smooth 3D viewport updates without overwhelming the renderer.
 */
export function useFieldStream(options: UseFieldStreamOptions): UseFieldStreamReturn {
  const {
    simulationId,
    enabled = true,
    onFrame,
    maxBufferSize = 30,
  } = options;

  const [currentFrame, setCurrentFrame] = useState<FieldPayload | null>(null);
  const [bufferSize, setBufferSize] = useState(0);
  const [isPaused, setIsPaused] = useState(false);

  const bufferRef = useRef<FieldPayload[]>([]);
  const frameTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const onFrameRef = useRef(onFrame);
  const isPausedRef = useRef(false);
  onFrameRef.current = onFrame;

  const wsBase = getWsUrl();
  const wsUrl =
    simulationId && enabled && wsBase
      ? `${wsBase}/ws/simulations/${simulationId}/fields`
      : null;

  const handleMessage = useCallback(
    (message: WSMessage) => {
      if (message.type !== "field_data") return;

      const payload = message.payload as FieldPayload;

      // Add to buffer, drop oldest if over limit
      bufferRef.current.push(payload);
      if (bufferRef.current.length > maxBufferSize) {
        bufferRef.current.shift();
      }
      setBufferSize(bufferRef.current.length);
    },
    [maxBufferSize]
  );

  // Throttled frame delivery
  useEffect(() => {
    const deliverFrame = () => {
      if (isPausedRef.current) return;
      if (bufferRef.current.length === 0) return;

      const frame = bufferRef.current.shift()!;
      setCurrentFrame(frame);
      setBufferSize(bufferRef.current.length);
      onFrameRef.current?.(frame);
    };

    frameTimerRef.current = setInterval(deliverFrame, FRAME_INTERVAL);

    return () => {
      if (frameTimerRef.current) {
        clearInterval(frameTimerRef.current);
        frameTimerRef.current = null;
      }
    };
  }, []);

  const { connectionState } = useWebSocket({
    url: wsUrl,
    autoConnect: !!wsUrl,
    onMessage: handleMessage,
  });

  const pause = useCallback(() => {
    isPausedRef.current = true;
    setIsPaused(true);
  }, []);

  const resume = useCallback(() => {
    isPausedRef.current = false;
    setIsPaused(false);
  }, []);

  // Clear buffer on simulation change
  useEffect(() => {
    bufferRef.current = [];
    setBufferSize(0);
    setCurrentFrame(null);
  }, [simulationId]);

  return {
    currentFrame,
    bufferSize,
    connectionState,
    pause,
    resume,
    isPaused,
  };
}
