"use client";

import { type ReactNode } from "react";

interface DrilldownProps {
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
  /** Content shown in the expandable area */
  detail: ReactNode;
  /** Optional accent color for expanded border */
  accentColor?: string;
}

/**
 * Drilldown component — inline expand/collapse pattern.
 *
 * Wraps a clickable summary (children) and an expandable detail area.
 * When expanded, the summary gains an accent border and the detail
 * slides in below with a scale-in animation.
 */
export function Drilldown({
  expanded,
  onToggle,
  children,
  detail,
  accentColor = "var(--accent-primary)",
}: DrilldownProps) {
  return (
    <div>
      {/* Clickable summary row */}
      <div
        role="button"
        tabIndex={0}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        style={{
          cursor: "pointer",
          borderLeft: expanded ? `2px solid ${accentColor}` : "2px solid transparent",
          transition: "border-color var(--transition-base, 150ms ease)",
        }}
      >
        {children}
      </div>

      {/* Expandable detail */}
      {expanded && (
        <div
          style={{
            marginLeft: 2,
            borderLeft: `1px solid ${accentColor}33`,
            paddingLeft: 16,
            paddingTop: 8,
            paddingBottom: 12,
            animation: "drilldown-in 200ms ease both",
          }}
        >
          {detail}
        </div>
      )}

      {/* Keyframe — injected once, harmless if duplicated */}
      <style>{`
        @keyframes drilldown-in {
          from {
            opacity: 0;
            transform: translateY(-4px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
      `}</style>
    </div>
  );
}

/**
 * DrilldownSection — a styled section inside a drilldown detail area.
 * Use for nested levels (level 2, level 3).
 */
export function DrilldownSection({
  title,
  children,
  accentColor,
}: {
  title?: string;
  children: ReactNode;
  accentColor?: string;
}) {
  return (
    <div
      style={{
        backgroundColor: "var(--bg-elevated, #0a0a0c)",
        border: "1px solid var(--border-subtle, #0e0e12)",
        borderRadius: "var(--radius-lg, 8px)",
        padding: 16,
        marginTop: 8,
      }}
    >
      {title && (
        <h4
          style={{
            fontSize: 12,
            fontWeight: 600,
            color: accentColor || "var(--text-secondary)",
            textTransform: "uppercase",
            letterSpacing: "0.04em",
            margin: "0 0 12px 0",
          }}
        >
          {title}
        </h4>
      )}
      {children}
    </div>
  );
}
