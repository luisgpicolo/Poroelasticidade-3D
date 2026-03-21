'use client';

import React from 'react';
import {
  SkipBack,
  ChevronLeft,
  Play,
  Pause,
  ChevronRight,
  SkipForward,
} from 'lucide-react';

interface TimelineScrubberProps {
  timeSteps: number[];
  currentStepIndex: number;
  isPlaying: boolean;
  playbackSpeed: number;
  /** Real solver step count (may differ from timeSteps.length which is capped for visualization) */
  solverSteps?: number;
  /** Real total simulation time */
  totalTime?: number;
  onStepChange: (index: number) => void;
  onPlayPause: () => void;
  onStepForward: () => void;
  onStepBackward: () => void;
  onSpeedChange: (speed: number) => void;
}

const SPEED_OPTIONS = [1, 2, 5, 10];

export default function TimelineScrubber({
  timeSteps,
  currentStepIndex,
  isPlaying,
  playbackSpeed,
  solverSteps,
  totalTime,
  onStepChange,
  onPlayPause,
  onStepForward,
  onStepBackward,
  onSpeedChange,
}: TimelineScrubberProps) {
  const lastIndex = timeSteps.length - 1;
  const realSteps = solverSteps ?? timeSteps.length;
  const realDt = totalTime && realSteps > 0 ? totalTime / realSteps : null;
  const isSampled = realSteps > timeSteps.length;
  const isAtStart = currentStepIndex <= 0;
  const isAtEnd = currentStepIndex >= lastIndex;
  const noSteps = timeSteps.length === 0;
  const currentTime = timeSteps[currentStepIndex] ?? 0;
  const fillPercent = lastIndex > 0 ? (currentStepIndex / lastIndex) * 100 : 0;

  const sliderId = 'timeline-scrubber-range';

  return (
    <>
      <style>{`
        #${sliderId} {
          -webkit-appearance: none;
          appearance: none;
          height: 3px;
          border-radius: 1.5px;
          outline: none;
          cursor: pointer;
          flex: 1;
          min-width: 120px;
          background: linear-gradient(
            to right,
            color-mix(in srgb, var(--accent-primary) 60%, transparent) 0%,
            color-mix(in srgb, var(--accent-primary) 60%, transparent) ${fillPercent}%,
            var(--bg-elevated) ${fillPercent}%,
            var(--bg-elevated) 100%
          );
        }
        #${sliderId}::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 12px;
          height: 12px;
          border-radius: 50%;
          background: var(--accent-primary);
          border: none;
          cursor: pointer;
          box-shadow: 0 1px 2px rgba(0,0,0,0.25);
          transition: transform 150ms ease;
        }
        #${sliderId}:hover::-webkit-slider-thumb {
          transform: scale(1.15);
        }
        #${sliderId}::-moz-range-thumb {
          width: 12px;
          height: 12px;
          border-radius: 50%;
          background: var(--accent-primary);
          border: none;
          cursor: pointer;
          box-shadow: 0 1px 2px rgba(0,0,0,0.25);
          transition: transform 150ms ease;
        }
        #${sliderId}:hover::-moz-range-thumb {
          transform: scale(1.15);
        }
        #${sliderId}::-moz-range-track {
          height: 3px;
          border-radius: 1.5px;
          background: transparent;
        }
      `}</style>

      <div
        style={{
          height: 48,
          display: 'flex',
          alignItems: 'center',
          paddingLeft: 16,
          paddingRight: 16,
          gap: 12,
          background: 'var(--bg-surface)',
          borderTop: '1px solid var(--border-subtle)',
        }}
      >
        {/* Transport controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <TransportButton
            onClick={() => onStepChange(0)}
            disabled={isAtStart || noSteps}
            aria-label="Go to first step"
          >
            <SkipBack size={16} />
          </TransportButton>

          <TransportButton
            onClick={onStepBackward}
            disabled={isAtStart || noSteps}
            aria-label="Step backward"
          >
            <ChevronLeft size={16} />
          </TransportButton>

          <TransportButton
            onClick={onPlayPause}
            disabled={noSteps}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause size={16} /> : <Play size={16} />}
          </TransportButton>

          <TransportButton
            onClick={onStepForward}
            disabled={isAtEnd || noSteps}
            aria-label="Step forward"
          >
            <ChevronRight size={16} />
          </TransportButton>

          <TransportButton
            onClick={() => onStepChange(lastIndex)}
            disabled={isAtEnd || noSteps}
            aria-label="Go to last step"
          >
            <SkipForward size={16} />
          </TransportButton>
        </div>

        {/* Step display */}
        <span
          style={{
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: 12,
            color: 'var(--text-secondary)',
            whiteSpace: 'nowrap',
          }}
        >
          Frame {currentStepIndex}/{lastIndex}{isSampled ? ` (${realSteps.toLocaleString()} steps)` : ''}
        </span>

        {/* Slider */}
        <input
          id={sliderId}
          type="range"
          min={0}
          max={lastIndex}
          value={currentStepIndex}
          onChange={(e) => onStepChange(Number(e.target.value))}
        />

        {/* Time display */}
        <span
          style={{
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: 12,
            color: 'var(--text-primary)',
            whiteSpace: 'nowrap',
          }}
        >
          t = {currentTime < 0.01 ? currentTime.toExponential(2) : currentTime.toFixed(4)}s
        </span>

        {/* dt display — shows the REAL solver dt, not the visualization frame dt */}
        {realDt !== null && (
          <span
            style={{
              fontFamily: 'var(--font-mono, monospace)',
              fontSize: 10,
              color: 'var(--text-tertiary)',
              whiteSpace: 'nowrap',
            }}
          >
            dt = {realDt < 0.01 ? realDt.toExponential(2) : realDt.toFixed(4)}s
          </span>
        )}

        {/* Speed selector */}
        <select
          value={playbackSpeed}
          onChange={(e) => onSpeedChange(Number(e.target.value))}
          style={{
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: 11,
            color: 'var(--text-secondary)',
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 6,
            padding: '2px 6px',
            height: 24,
            cursor: 'pointer',
            outline: 'none',
          }}
        >
          {SPEED_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s}x
            </option>
          ))}
        </select>
      </div>
    </>
  );
}

/* ---- Transport button ---- */

function TransportButton({
  onClick,
  disabled,
  children,
  ...rest
}: {
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'disabled' | 'children'>) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      {...rest}
      style={{
        width: 28,
        height: 28,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'transparent',
        border: 'none',
        borderRadius: 6,
        color: disabled ? 'var(--text-disabled)' : 'var(--text-tertiary)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        padding: 0,
        transition: 'background 150ms ease, color 150ms ease',
      }}
      onMouseEnter={(e) => {
        if (!disabled) {
          const el = e.currentTarget as HTMLButtonElement;
          el.style.background = 'var(--bg-hover)';
          el.style.color = 'var(--text-primary)';
        }
      }}
      onMouseLeave={(e) => {
        const el = e.currentTarget as HTMLButtonElement;
        el.style.background = 'transparent';
        el.style.color = disabled ? 'var(--text-disabled)' : 'var(--text-tertiary)';
      }}
    >
      {children}
    </button>
  );
}
