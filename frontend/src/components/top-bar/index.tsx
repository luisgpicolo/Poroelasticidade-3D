'use client';

import React from 'react';
import Link from 'next/link';
import { StatusBadge } from '@/components/status-badge';

interface TopBarProps {
  simulationName: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  detail?: string;
}

function LogoIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--accent-primary, #00e5ff)"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {/* Outer hexagon */}
      <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" />
      {/* Inner connections forming mesh/atom */}
      <line x1="12" y1="2" x2="12" y2="22" />
      <line x1="3" y1="7" x2="21" y2="17" />
      <line x1="21" y1="7" x2="3" y2="17" />
      {/* Center node */}
      <circle cx="12" cy="12" r="2" fill="var(--accent-primary, #00e5ff)" stroke="none" />
    </svg>
  );
}

export function TopBar({ simulationName, status, detail }: TopBarProps) {
  return (
    <header
      className="flex items-center px-4 gap-3 shrink-0"
      style={{
        height: 48,
        backgroundColor: 'var(--bg-surface)',
        borderBottom: '1px solid var(--border-subtle)',
      }}
    >
      {/* Logo */}
      <div className="flex items-center gap-2">
        <LogoIcon />
        <span
          className="font-semibold whitespace-nowrap"
          style={{ fontSize: 16, color: 'var(--text-primary)' }}
        >
          Poroelasticidade 3D
        </span>
      </div>

      {/* Breadcrumb separator */}
      <span style={{ color: 'var(--text-tertiary)' }}>/</span>

      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 min-w-0">
        <Link
          href="/simulations"
          className="text-sm whitespace-nowrap hover:underline"
          style={{ color: 'var(--text-tertiary)' }}
          onMouseEnter={(e: React.MouseEvent<HTMLAnchorElement>) => {
            e.currentTarget.style.color = 'var(--text-secondary)';
          }}
          onMouseLeave={(e: React.MouseEvent<HTMLAnchorElement>) => {
            e.currentTarget.style.color = 'var(--text-tertiary)';
          }}
        >
          Simulations
        </Link>
        <span style={{ color: 'var(--text-tertiary)' }}>/</span>
        <span
          className="text-sm font-medium truncate"
          style={{ color: 'var(--text-secondary)' }}
        >
          {simulationName}
        </span>
      </nav>

      {/* Flex spacer */}
      <div className="flex-1" />

      {/* Status badge */}
      <StatusBadge status={status} detail={detail} />

      {/* Vertical separator */}
      <div
        style={{
          width: 1,
          height: 24,
          backgroundColor: 'var(--border-subtle)',
        }}
      />

      {/* Avatar */}
      <div
        className="flex items-center justify-center rounded-full shrink-0 text-xs font-semibold"
        style={{
          width: 32,
          height: 32,
          backgroundColor: 'var(--accent-subtle)',
          color: 'var(--accent-primary)',
        }}
      >
        LP
      </div>
    </header>
  );
}

export type { TopBarProps };
export default TopBar;
