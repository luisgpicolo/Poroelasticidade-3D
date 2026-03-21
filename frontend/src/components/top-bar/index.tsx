'use client';

import React from 'react';
import Link from 'next/link';
import { StatusBadge } from '@/components/status-badge';

interface TopBarProps {
  simulationName: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  detail?: string;
}

/** 16px stroke-only hexagon logo */
function LogoIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--accent-primary)"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
    >
      <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" />
    </svg>
  );
}

/** Chevron separator for breadcrumb */
function ChevronRight() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="var(--text-tertiary)"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0, opacity: 0.7 }}
    >
      <path d="M6 4l4 4-4 4" />
    </svg>
  );
}

export function TopBar({ simulationName, status, detail }: TopBarProps) {
  return (
    <header
      style={{
        display: 'flex',
        alignItems: 'center',
        height: 44,
        padding: '0 var(--space-4)',
        backgroundColor: 'var(--bg-surface)',
        boxShadow: 'var(--shadow-sm)',
        position: 'relative',
        zIndex: 10,
        flexShrink: 0,
      }}
    >
      {/* Left: logo + breadcrumb */}
      <nav
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-2)',
          minWidth: 0,
        }}
      >
        <LogoIcon />

        <Link
          href="/simulations"
          style={{
            fontSize: 13,
            color: 'var(--text-link)',
            textDecoration: 'none',
            whiteSpace: 'nowrap',
            transition: 'color var(--transition-base)',
          }}
          onMouseEnter={(e: React.MouseEvent<HTMLAnchorElement>) => {
            e.currentTarget.style.color = 'var(--text-primary)';
          }}
          onMouseLeave={(e: React.MouseEvent<HTMLAnchorElement>) => {
            e.currentTarget.style.color = 'var(--text-link)';
          }}
        >
          Simulations
        </Link>

        <ChevronRight />

        <span
          style={{
            fontSize: 13,
            fontWeight: 500,
            color: 'var(--text-secondary)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            maxWidth: 280,
          }}
        >
          {simulationName}
        </span>
      </nav>

      {/* Center: breathing room */}
      <div style={{ flex: 1 }} />

      {/* Right: status + separator + avatar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-3)',
          flexShrink: 0,
        }}
      >
        <StatusBadge status={status} detail={detail} size="sm" />

        {/* Vertical separator */}
        <div
          style={{
            width: 1,
            height: 20,
            backgroundColor: 'var(--border-subtle)',
            flexShrink: 0,
          }}
        />

        {/* Avatar */}
        <div
          style={{
            width: 28,
            height: 28,
            borderRadius: 9999,
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-tertiary)',
            fontFamily: 'var(--font-mono)',
            fontSize: 11,
            fontWeight: 500,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            transition: 'background-color var(--transition-base)',
            cursor: 'default',
            userSelect: 'none',
          }}
        >
          LP
        </div>
      </div>
    </header>
  );
}

export type { TopBarProps };
export default TopBar;
