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
  onStepChange,
  onPlayPause,
  onStepForward,
  onStepBackward,
  onSpeedChange,
}: TimelineScrubberProps) {
  const lastIndex = timeSteps.length - 1;
  const isAtStart = currentStepIndex <= 0;
  const isAtEnd = currentStepIndex >= lastIndex;
  const currentTime = timeSteps[currentStepIndex] ?? 0;
  const fillPercent = lastIndex > 0 ? (currentStepIndex / lastIndex) * 100 : 0;

  const sliderId = 'timeline-scrubber-range';

  return (
    <>
      <style>{`
        #${sliderId} {
          -webkit-appearance: none;
          appearance: none;
          height: 4px;
          border-radius: 2px;
          outline: none;
          cursor: pointer;
          flex: 1;
          min-width: 120px;
          background: linear-gradient(
            to right,
            color-mix(in srgb, var(--accent-primary) 50%, transparent) 0%,
            color-mix(in srgb, var(--accent-primary) 50%, transparent) ${fillPercent}%,
            var(--border-default) ${fillPercent}%,
            var(--border-default) 100%
          );
        }
        #${sliderId}::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 14px;
          height: 14px;
          border-radius: 50%;
          background: var(--accent-primary);
          border: none;
          cursor: pointer;
        }
        #${sliderId}::-moz-range-thumb {
          width: 14px;
          height: 14px;
          border-radius: 50%;
          background: var(--accent-primary);
          border: none;
          cursor: pointer;
        }
        #${sliderId}::-moz-range-track {
          height: 4px;
          border-radius: 2px;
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
            disabled={isAtStart}
            aria-label="Go to first step"
          >
            <SkipBack size={16} />
          </TransportButton>

          <TransportButton
            onClick={onStepBackward}
            disabled={isAtStart}
            aria-label="Step backward"
          >
            <ChevronLeft size={16} />
          </TransportButton>

          <TransportButton
            onClick={onPlayPause}
            disabled={timeSteps.length === 0}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause size={16} /> : <Play size={16} />}
          </TransportButton>

          <TransportButton
            onClick={onStepForward}
            disabled={isAtEnd}
            aria-label="Step forward"
          >
            <ChevronRight size={16} />
          </TransportButton>

          <TransportButton
            onClick={() => onStepChange(lastIndex)}
            disabled={isAtEnd}
            aria-label="Go to last step"
          >
            <SkipForward size={16} />
          </TransportButton>
        </div>

        {/* Step display */}
        <span
          style={{
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: 13,
            color: 'var(--text-secondary)',
            whiteSpace: 'nowrap',
          }}
        >
          Step: {currentStepIndex} / {lastIndex}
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
            fontSize: 13,
            color: 'var(--text-primary)',
            whiteSpace: 'nowrap',
          }}
        >
          t = {currentTime.toFixed(2)}s
        </span>

        {/* Speed selector */}
        <select
          value={playbackSpeed}
          onChange={(e) => onSpeedChange(Number(e.target.value))}
          style={{
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: 13,
            color: 'var(--text-secondary)',
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-default)',
            borderRadius: 4,
            padding: '2px 6px',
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
        borderRadius: 4,
        color: disabled ? 'var(--text-disabled)' : 'var(--text-secondary)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        padding: 0,
        transition: 'color 150ms',
      }}
      onMouseEnter={(e) => {
        if (!disabled) {
          (e.currentTarget as HTMLButtonElement).style.color =
            'var(--text-primary)';
        }
      }}
      onMouseLeave={(e) => {
        (e.currentTarget as HTMLButtonElement).style.color = disabled
          ? 'var(--text-disabled)'
          : 'var(--text-secondary)';
      }}
    >
      {children}
    </button>
  );
}
