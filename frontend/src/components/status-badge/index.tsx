'use client';

import React, { useEffect, useRef } from 'react';

type StatusType = 'pending' | 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'warning';

interface StatusBadgeProps {
  status: StatusType;
  detail?: string;
  size?: 'xs' | 'sm' | 'md';
}

const statusConfig: Record<StatusType, { cssVar: string; label: string }> = {
  completed:  { cssVar: 'var(--status-success)',  label: 'Concluída' },
  running:    { cssVar: 'var(--status-running)',  label: 'Executando' },
  failed:     { cssVar: 'var(--status-error)',    label: 'Falhou' },
  pending:    { cssVar: 'var(--status-queued)',   label: 'Pendente' },
  queued:     { cssVar: 'var(--status-queued)',   label: 'Na fila' },
  cancelled:  { cssVar: 'var(--status-queued)',   label: 'Cancelada' },
  warning:    { cssVar: 'var(--status-warning)',  label: 'Aviso' },
};

const sizeConfig = {
  xs: { dot: 6, fontSize: 11, detailFontSize: 10, px: 6,  py: 2,  gap: 5 },
  sm: { dot: 8, fontSize: 12, detailFontSize: 11, px: 8,  py: 3,  gap: 6 },
  md: { dot: 8, fontSize: 13, detailFontSize: 11, px: 10, py: 4,  gap: 7 },
};

export function StatusBadge({ status, detail, size = 'md' }: StatusBadgeProps) {
  const { cssVar: color, label } = statusConfig[status] ?? statusConfig.pending;
  const s = sizeConfig[size];
  const isRunning = status === 'running';
  const isPendingLike = status === 'pending' || status === 'queued';
  const ref = useRef<HTMLSpanElement>(null);

  // Entry animation: scale-in on first render (skipped under prefers-reduced-motion)
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    el.style.transform = 'scale(0.85)';
    el.style.opacity = '0';
    requestAnimationFrame(() => {
      el.style.transition = 'transform 200ms cubic-bezier(0.34,1.56,0.64,1), opacity 200ms ease';
      el.style.transform = 'scale(1)';
      el.style.opacity = '1';
    });
  }, []);

  return (
    <>
      <style>{`
        @keyframes sb-ring-pulse {
          0% {
            box-shadow: 0 0 0 0 var(--status-running);
            opacity: 0.55;
          }
          70% {
            box-shadow: 0 0 0 5px transparent;
            opacity: 0;
          }
          100% {
            box-shadow: 0 0 0 5px transparent;
            opacity: 0;
          }
        }
        @keyframes sb-slow-pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.4; }
        }
      `}</style>
      <span
        ref={ref}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: s.gap,
          padding: `${s.py}px ${s.px}px`,
          borderRadius: 9999,
          border: `1px solid color-mix(in srgb, ${color} 20%, transparent)`,
          backgroundColor: `color-mix(in srgb, ${color} 8%, transparent)`,
          lineHeight: 1,
          whiteSpace: 'nowrap',
          willChange: 'transform, opacity',
        }}
      >
        {/* Dot with optional animation ring */}
        <span
          style={{
            position: 'relative',
            flexShrink: 0,
            width: s.dot,
            height: s.dot,
          }}
        >
          <span
            style={{
              display: 'block',
              width: s.dot,
              height: s.dot,
              borderRadius: 9999,
              backgroundColor: color,
              animation: isPendingLike ? 'sb-slow-pulse 2.4s ease-in-out infinite' : undefined,
            }}
          />
          {isRunning && (
            <span
              style={{
                position: 'absolute',
                inset: 0,
                borderRadius: 9999,
                animation: 'sb-ring-pulse 1.8s cubic-bezier(0.4, 0, 0.2, 1) infinite',
              }}
            />
          )}
        </span>

        {/* Label */}
        <span
          style={{
            fontSize: s.fontSize,
            fontWeight: 500,
            color,
            lineHeight: 1,
          }}
        >
          {label}
        </span>

        {/* Detail */}
        {detail && (
          <span
            style={{
              fontSize: s.detailFontSize,
              fontFamily: 'var(--font-mono)',
              color: 'var(--text-tertiary)',
              lineHeight: 1,
            }}
          >
            {detail}
          </span>
        )}
      </span>
    </>
  );
}

export type { StatusBadgeProps };
export default StatusBadge;
