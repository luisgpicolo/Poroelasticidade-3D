'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronLeft,
  ChevronRight,
  Repeat,
} from 'lucide-react';
import type { MeshData } from './index';
import { fieldMinMax, fieldAverage } from './index';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface TimelineControlsProps {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  onStepChange: (step: number) => void;
  /** External play state (optional - uses internal if not provided) */
  isPlaying?: boolean;
  onPlayPause?: () => void;
  onStepForward?: () => void;
  onStepBackward?: () => void;
  onSpeedChange?: (speed: number) => void;
  playbackSpeed?: number;
}

const SPEED_OPTIONS = [0.5, 1, 2, 4];

// ---------------------------------------------------------------------------
// TimelineControls
// ---------------------------------------------------------------------------

export function TimelineControls({
  meshData,
  activeField,
  currentStepIndex,
  onStepChange,
  isPlaying: externalIsPlaying,
  onPlayPause: externalOnPlayPause,
  onStepForward: externalStepForward,
  onStepBackward: externalStepBackward,
  onSpeedChange: externalSpeedChange,
  playbackSpeed: externalSpeed,
}: TimelineControlsProps) {
  const [internalIsPlaying, setInternalIsPlaying] = useState(false);
  const [internalSpeed, setInternalSpeed] = useState(1);
  const [loopMode, setLoopMode] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const isPlaying = externalIsPlaying ?? internalIsPlaying;
  const speed = externalSpeed ?? internalSpeed;
  const totalSteps = meshData.time_steps?.length ?? 0;
  const maxIndex = Math.max(0, totalSteps - 1);

  // Internal playback
  useEffect(() => {
    if (externalOnPlayPause) return; // External control

    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    if (!internalIsPlaying || totalSteps <= 1) return;

    const ms = 500 / internalSpeed;
    intervalRef.current = setInterval(() => {
      onStepChange(currentStepIndex >= maxIndex
        ? (loopMode ? 0 : (setInternalIsPlaying(false), currentStepIndex))
        : currentStepIndex + 1
      );
    }, ms);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [internalIsPlaying, internalSpeed, currentStepIndex, maxIndex, totalSteps, loopMode, externalOnPlayPause, onStepChange]);

  const handlePlayPause = useCallback(() => {
    if (externalOnPlayPause) {
      externalOnPlayPause();
    } else {
      setInternalIsPlaying((prev) => {
        if (!prev && currentStepIndex >= maxIndex) {
          onStepChange(0);
        }
        return !prev;
      });
    }
  }, [externalOnPlayPause, currentStepIndex, maxIndex, onStepChange]);

  const handleStepForward = useCallback(() => {
    if (externalStepForward) {
      externalStepForward();
    } else {
      setInternalIsPlaying(false);
      onStepChange(Math.min(maxIndex, currentStepIndex + 1));
    }
  }, [externalStepForward, currentStepIndex, maxIndex, onStepChange]);

  const handleStepBackward = useCallback(() => {
    if (externalStepBackward) {
      externalStepBackward();
    } else {
      setInternalIsPlaying(false);
      onStepChange(Math.max(0, currentStepIndex - 1));
    }
  }, [externalStepBackward, currentStepIndex, onStepChange]);

  const handleSpeedChange = useCallback((s: number) => {
    if (externalSpeedChange) {
      externalSpeedChange(s);
    } else {
      setInternalSpeed(s);
    }
  }, [externalSpeedChange]);

  const handleJumpToStart = useCallback(() => {
    if (!externalOnPlayPause) setInternalIsPlaying(false);
    onStepChange(0);
  }, [externalOnPlayPause, onStepChange]);

  const handleJumpToEnd = useCallback(() => {
    if (!externalOnPlayPause) setInternalIsPlaying(false);
    onStepChange(maxIndex);
  }, [externalOnPlayPause, maxIndex, onStepChange]);

  // Current field statistics
  const stats = useMemo(() => {
    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps) return null;
    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return null;
    const { min, max } = fieldMinMax(fieldData);
    const avg = fieldAverage(fieldData);
    return { min, max, avg };
  }, [meshData, activeField, currentStepIndex]);

  const currentTime = meshData.time_steps?.[currentStepIndex] ?? 0;

  const btnStyle: React.CSSProperties = {
    width: 30,
    height: 30,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: '1px solid var(--border-subtle, #333)',
    borderRadius: 6,
    background: 'var(--bg-surface, #1a1a22)',
    color: 'var(--text-secondary, #a1a1aa)',
    cursor: 'pointer',
    padding: 0,
    flexShrink: 0,
  };

  const activeBtnStyle: React.CSSProperties = {
    ...btnStyle,
    background: 'var(--accent-subtle, rgba(59,130,246,0.15))',
    borderColor: 'var(--accent-primary, #3b82f6)',
    color: 'var(--accent-primary, #3b82f6)',
  };

  return (
    <div
      style={{
        position: 'absolute',
        bottom: 48,
        left: '50%',
        transform: 'translateX(-50%)',
        background: 'var(--bg-elevated, rgba(20,20,24,0.95))',
        border: '1px solid var(--border-subtle, #333)',
        borderRadius: 10,
        padding: '8px 14px',
        zIndex: 15,
        backdropFilter: 'blur(12px)',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        minWidth: 400,
      }}
    >
      {/* Timeline scrubber */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{
          fontSize: 9,
          fontFamily: 'var(--font-mono, monospace)',
          color: 'var(--text-tertiary, #666)',
          minWidth: 40,
          textAlign: 'right',
        }}>
          {currentStepIndex}/{maxIndex}
        </span>
        <input
          type="range"
          min={0}
          max={maxIndex}
          step={1}
          value={currentStepIndex}
          onChange={(e) => {
            if (!externalOnPlayPause) setInternalIsPlaying(false);
            onStepChange(parseInt(e.target.value, 10));
          }}
          style={{
            flex: 1,
            height: 4,
            accentColor: 'var(--accent-primary, #3b82f6)',
          }}
        />
        <span style={{
          fontSize: 9,
          fontFamily: 'var(--font-mono, monospace)',
          color: 'var(--text-tertiary, #666)',
          minWidth: 60,
        }}>
          t = {currentTime.toFixed(4)}s
        </span>
      </div>

      {/* Controls row */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, justifyContent: 'center' }}>
        {/* Jump to start */}
        <button onClick={handleJumpToStart} style={btnStyle} title="Jump to start">
          <SkipBack size={14} />
        </button>

        {/* Step backward */}
        <button onClick={handleStepBackward} style={btnStyle} title="Step backward">
          <ChevronLeft size={16} />
        </button>

        {/* Play/Pause */}
        <button
          onClick={handlePlayPause}
          style={isPlaying ? activeBtnStyle : { ...btnStyle, width: 36, height: 36, borderRadius: 8 }}
          title={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? <Pause size={16} /> : <Play size={16} />}
        </button>

        {/* Step forward */}
        <button onClick={handleStepForward} style={btnStyle} title="Step forward">
          <ChevronRight size={16} />
        </button>

        {/* Jump to end */}
        <button onClick={handleJumpToEnd} style={btnStyle} title="Jump to end">
          <SkipForward size={14} />
        </button>

        {/* Spacer */}
        <div style={{ width: 8 }} />

        {/* Speed controls */}
        {SPEED_OPTIONS.map((s) => (
          <button
            key={s}
            onClick={() => handleSpeedChange(s)}
            style={speed === s ? activeBtnStyle : { ...btnStyle, width: 'auto', padding: '0 6px' }}
            title={`${s}x speed`}
          >
            <span style={{ fontSize: 10, fontFamily: 'var(--font-mono, monospace)', fontWeight: 600 }}>
              {s}x
            </span>
          </button>
        ))}

        {/* Spacer */}
        <div style={{ width: 4 }} />

        {/* Loop toggle */}
        <button
          onClick={() => setLoopMode((l) => !l)}
          style={loopMode ? activeBtnStyle : btnStyle}
          title={loopMode ? 'Loop enabled' : 'Loop disabled'}
        >
          <Repeat size={14} />
        </button>
      </div>

      {/* Statistics row */}
      {stats && (
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 9,
          fontFamily: 'var(--font-mono, monospace)',
          color: 'var(--text-tertiary, #888)',
          borderTop: '1px solid var(--border-subtle, #333)',
          paddingTop: 4,
        }}>
          <span>{activeField.replace(/_/g, ' ')}</span>
          <span>min: {stats.min.toExponential(3)}</span>
          <span>avg: {stats.avg.toExponential(3)}</span>
          <span>max: {stats.max.toExponential(3)}</span>
        </div>
      )}
    </div>
  );
}

export default TimelineControls;
