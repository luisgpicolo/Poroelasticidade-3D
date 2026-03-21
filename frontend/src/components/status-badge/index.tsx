'use client';

import React from 'react';

interface StatusBadgeProps {
  status: 'pending' | 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  detail?: string;
  size?: 'sm' | 'md';
}

const statusConfig: Record<
  StatusBadgeProps['status'],
  { color: string; label: string }
> = {
  pending:   { color: '#606070', label: 'Pending' },
  queued:    { color: '#606070', label: 'Queued' },
  running:   { color: '#7c5cff', label: 'Running' },
  completed: { color: '#00e68a', label: 'Completed' },
  failed:    { color: '#ff4060', label: 'Failed' },
  cancelled: { color: '#404050', label: 'Cancelled' },
};

export function StatusBadge({ status, detail, size = 'md' }: StatusBadgeProps) {
  const { color, label } = statusConfig[status];
  const isRunning = status === 'running';

  const pillPadding = size === 'sm' ? 'px-2 py-0.5 gap-1.5' : 'px-3 py-1 gap-2';
  const labelSize = size === 'sm' ? 'text-[11px]' : 'text-[13px]';
  const detailSize = 'text-[11px]';
  const dotSize = 'h-2 w-2'; // 8px

  return (
    <span
      className={`inline-flex items-center rounded-full ${pillPadding}`}
      style={{
        border: `1px solid color-mix(in srgb, ${color} 30%, transparent)`,
        backgroundColor: `color-mix(in srgb, ${color} 8%, transparent)`,
      }}
    >
      {/* Status dot */}
      <span className="relative flex-shrink-0">
        <span
          className={`block rounded-full ${dotSize}`}
          style={{ backgroundColor: color }}
        />
        {isRunning && (
          <span
            className={`absolute inset-0 rounded-full ${dotSize} animate-statusPulse`}
            style={{ backgroundColor: color }}
          />
        )}
      </span>

      {/* Label */}
      <span
        className={`font-medium leading-none ${labelSize}`}
        style={{ color }}
      >
        {label}
      </span>

      {/* Detail */}
      {detail && (
        <span
          className={`leading-none ${detailSize}`}
          style={{ color: 'var(--text-disabled, #404050)', opacity: 0.7 }}
        >
          {detail}
        </span>
      )}

      {/* Pulse animation keyframes */}
      {isRunning && (
        <style>{`
          @keyframes statusPulse {
            0% { opacity: 0.6; transform: scale(1); }
            50% { opacity: 0; transform: scale(2.2); }
            100% { opacity: 0; transform: scale(2.2); }
          }
          .animate-statusPulse {
            animation: statusPulse 1.8s ease-out infinite;
          }
        `}</style>
      )}
    </span>
  );
}

export type { StatusBadgeProps };
export default StatusBadge;
