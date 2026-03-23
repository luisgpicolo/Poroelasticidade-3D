"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import {
  LayoutDashboard,
  FlaskConical,
  Plus,
  BrainCircuit,
  LineChart,
  BarChart3,
  Cpu,
  Settings,
  ChevronsLeft,
  ChevronsRight,
  Database,
  Target,
} from "lucide-react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useSidebar } from "@/app/providers";
import { useDeploymentMode } from "@/components/deployment-mode";
import type { LucideIcon } from "lucide-react";

/* ── Navigation definition ── */

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  accent?: boolean;
  badge?: string;
}

const navItems: NavItem[] = [
  { label: "Dashboard", href: "/", icon: LayoutDashboard },
  { label: "Simulations", href: "/simulations", icon: FlaskConical },
  { label: "New Simulation", href: "/simulations/new", icon: Plus, accent: true },
  { label: "Analytics", href: "/analytics", icon: BrainCircuit },
  { label: "Séries Temporais", href: "/timeseries", icon: LineChart, badge: "NEW" },
  { label: "Sensibilidade", href: "/sensitivity", icon: BarChart3, badge: "NEW" },
  { label: "Experimentos", href: "/experiments", icon: Database, badge: "NEW" },
  { label: "Otimização", href: "/optimization", icon: Target, badge: "NEW" },
  { label: "Surrogate ML", href: "/surrogate", icon: BrainCircuit, badge: "NEW" },
  { label: "FEniCSx Solver", href: "/solver", icon: Cpu, badge: "NEW" },
  { label: "Settings", href: "/settings", icon: Settings },
];

/* ── Sidebar component ── */

export function Sidebar() {
  const pathname = usePathname();
  const { isCollapsed, toggle } = useSidebar();

  // Keyboard shortcut: [ to toggle
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (
        e.key === "[" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        toggle();
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [toggle]);

  const width = isCollapsed ? 52 : 220;

  return (
    <Tooltip.Provider delayDuration={300} skipDelayDuration={0}>
      <aside
        style={{
          width,
          minWidth: width,
          transition: "width 200ms cubic-bezier(0.4, 0, 0.2, 1), min-width 200ms cubic-bezier(0.4, 0, 0.2, 1)",
          background: "var(--bg-surface)",
          borderRight: "1px solid var(--border-subtle)",
          display: "flex",
          flexDirection: "column",
          height: "100%",
          overflow: "hidden",
          userSelect: "none",
        }}
      >
        {/* ── Logo ── */}
        <div
          style={{
            height: 52,
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: isCollapsed ? "0 16px" : "0 16px",
            borderBottom: "1px solid var(--border-subtle)",
            flexShrink: 0,
          }}
        >
          <HexLogo size={20} />
          {!isCollapsed && (
            <span
              style={{
                fontSize: 15,
                fontWeight: 700,
                color: "var(--text-primary)",
                letterSpacing: "-0.02em",
                whiteSpace: "nowrap",
              }}
            >
              Poro3D
            </span>
          )}
        </div>

        {/* ── Nav items ── */}
        <nav
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            gap: 2,
            padding: "12px 8px",
            overflowY: "auto",
            overflowX: "hidden",
          }}
        >
          {navItems.map((item) => {
            const isActive =
              item.href === "/"
                ? pathname === "/"
                : pathname === item.href ||
                  (item.href !== "/simulations/new" &&
                    pathname.startsWith(item.href + "/"));

            return (
              <NavLink
                key={item.href}
                item={item}
                isActive={isActive}
                isCollapsed={isCollapsed}
              />
            );
          })}
        </nav>

        {/* ── Deployment mode indicator ── */}
        <DeploymentModeIndicator isCollapsed={isCollapsed} />

        {/* ── Bottom controls ── */}
        <div
          style={{
            borderTop: "1px solid var(--border-subtle)",
            padding: "8px",
            flexShrink: 0,
          }}
        >
          <button
            onClick={toggle}
            aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            style={{
              width: "100%",
              height: 36,
              display: "flex",
              alignItems: "center",
              justifyContent: isCollapsed ? "center" : "flex-start",
              gap: 8,
              padding: isCollapsed ? 0 : "0 10px",
              borderRadius: 6,
              border: "none",
              background: "transparent",
              color: "var(--text-tertiary)",
              cursor: "pointer",
              transition: "color 150ms, background 150ms",
              fontSize: 12,
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "var(--bg-hover)";
              e.currentTarget.style.color = "var(--text-secondary)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
              e.currentTarget.style.color = "var(--text-tertiary)";
            }}
          >
            {isCollapsed ? (
              <ChevronsRight size={18} />
            ) : (
              <>
                <ChevronsLeft size={18} />
                <span style={{ flex: 1, textAlign: "left" }}>Collapse</span>
                <kbd
                  style={{
                    fontSize: 11,
                    fontFamily: "var(--font-mono)",
                    color: "var(--text-tertiary)",
                    background: "var(--bg-elevated)",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: 4,
                    padding: "1px 5px",
                    lineHeight: "16px",
                  }}
                >
                  [
                </kbd>
              </>
            )}
          </button>
        </div>
      </aside>
    </Tooltip.Provider>
  );
}

/* ── NavLink with tooltip when collapsed ── */

function NavLink({
  item,
  isActive,
  isCollapsed,
}: {
  item: NavItem;
  isActive: boolean;
  isCollapsed: boolean;
}) {
  const Icon = item.icon;
  const accentColor = "var(--accent-primary)";

  const linkContent = (
    <Link
      href={item.href}
      style={{
        height: 36,
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: isCollapsed ? "0" : "0 10px",
        justifyContent: isCollapsed ? "center" : "flex-start",
        borderRadius: 6,
        textDecoration: "none",
        fontSize: 13,
        fontWeight: 500,
        whiteSpace: "nowrap",
        overflow: "hidden",
        transition: "background 150ms, color 150ms",
        position: "relative",
        color: item.accent
          ? accentColor
          : isActive
          ? "var(--text-primary)"
          : "var(--text-secondary)",
        background: isActive ? "var(--bg-active)" : "transparent",
      }}
      onMouseEnter={(e) => {
        if (!isActive) {
          e.currentTarget.style.background = "var(--bg-hover)";
          e.currentTarget.style.color = item.accent
            ? accentColor
            : "var(--text-primary)";
        }
      }}
      onMouseLeave={(e) => {
        if (!isActive) {
          e.currentTarget.style.background = "transparent";
          e.currentTarget.style.color = item.accent
            ? accentColor
            : "var(--text-secondary)";
        }
      }}
    >
      {/* Active indicator bar */}
      {isActive && (
        <span
          style={{
            position: "absolute",
            left: 0,
            top: 6,
            bottom: 6,
            width: 2,
            borderRadius: 1,
            background: "var(--accent-primary)",
          }}
        />
      )}

      <Icon
        size={18}
        style={{
          flexShrink: 0,
          color: item.accent
            ? accentColor
            : isActive
            ? "var(--text-primary)"
            : "var(--text-tertiary)",
        }}
      />

      {!isCollapsed && (
        <>
          <span>{item.label}</span>
          {item.badge && (
            <span
              style={{
                fontSize: 8,
                fontWeight: 700,
                lineHeight: 1,
                padding: "2px 4px",
                borderRadius: 2,
                background: "var(--accent-subtle)",
                color: "var(--accent-primary)",
                letterSpacing: "0.04em",
                flexShrink: 0,
              }}
            >
              {item.badge}
            </span>
          )}
        </>
      )}
    </Link>
  );

  if (isCollapsed) {
    return (
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{linkContent}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="right"
            sideOffset={8}
            style={{
              background: "var(--bg-elevated)",
              color: "var(--text-primary)",
              fontSize: 12,
              fontWeight: 500,
              padding: "4px 10px",
              borderRadius: 6,
              border: "1px solid var(--border-subtle)",
              boxShadow: "var(--shadow-md)",
              zIndex: 50,
              whiteSpace: "nowrap",
              animationDuration: "150ms",
            }}
          >
            {item.label}
            <Tooltip.Arrow
              style={{ fill: "var(--bg-elevated)" }}
              width={8}
              height={4}
            />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    );
  }

  return linkContent;
}

/* ── Deployment mode indicator ── */

function DeploymentModeIndicator({ isCollapsed }: { isCollapsed: boolean }) {
  const { mode, setMode, solverLabel } = useDeploymentMode();
  const isLocal = mode === "local";
  const color = isLocal ? "#22c55e" : "#3b82f6";

  return (
    <button
      onClick={() => setMode(isLocal ? "cloud" : "local")}
      title={`Modo: ${isLocal ? "Local (Docker)" : "Cloud (Vercel)"}\nSolver: ${solverLabel}\nClique para alternar`}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: isCollapsed ? "6px 0" : "6px 12px",
        justifyContent: isCollapsed ? "center" : "flex-start",
        margin: "0 8px",
        borderRadius: 6,
        border: `1px solid ${color}33`,
        background: `${color}0d`,
        cursor: "pointer",
        flexShrink: 0,
        fontSize: 10,
        fontFamily: "var(--font-mono, monospace)",
        color,
        fontWeight: 600,
        letterSpacing: "0.03em",
        transition: "all 150ms ease",
      }}
    >
      <span style={{ width: 6, height: 6, borderRadius: "50%", background: color, flexShrink: 0 }} />
      {!isCollapsed && (
        <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {isLocal ? "LOCAL" : "CLOUD"} — {isLocal ? "FEniCSx" : "Analítico"}
        </span>
      )}
    </button>
  );
}

/* ── Hexagonal mesh logo ── */

function HexLogo({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      style={{ flexShrink: 0 }}
    >
      {/* Outer hexagon */}
      <path
        d="M12 2L21.5 7.5V16.5L12 22L2.5 16.5V7.5L12 2Z"
        stroke="var(--accent-primary)"
        strokeWidth="1.5"
        strokeLinejoin="round"
        fill="none"
      />
      {/* Inner mesh lines */}
      <path
        d="M12 2V22M2.5 7.5L21.5 16.5M21.5 7.5L2.5 16.5"
        stroke="var(--accent-primary)"
        strokeWidth="1"
        strokeLinejoin="round"
        opacity="0.5"
      />
      {/* Center node */}
      <circle cx="12" cy="12" r="1.5" fill="var(--accent-primary)" />
    </svg>
  );
}
