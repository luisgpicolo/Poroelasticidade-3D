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
  Settings,
  ChevronsLeft,
  ChevronsRight,
  Database,
  Target,
  BookOpen,
} from "lucide-react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useSidebar } from "@/app/providers";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

/* ── Navigation definition ── */

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  accent?: boolean;
  badge?: string;
}

interface NavSection {
  label: string;
  items: NavItem[];
}

const navSections: NavSection[] = [
  {
    label: "Operação",
    items: [
      { label: "Guia da Plataforma", href: "/", icon: BookOpen },
      { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
      { label: "Simulações", href: "/simulations", icon: FlaskConical },
      { label: "Nova Simulação", href: "/solver", icon: Plus, accent: true },
    ],
  },
  {
    label: "Análise",
    items: [
      { label: "Analytics", href: "/analytics", icon: BrainCircuit },
      { label: "Séries Temporais", href: "/timeseries", icon: LineChart },
      { label: "Sensibilidade", href: "/sensitivity", icon: BarChart3 },
    ],
  },
  {
    label: "ML & Otimização",
    items: [
      { label: "Experimentos", href: "/experiments", icon: Database },
      { label: "Otimização", href: "/optimization", icon: Target },
      { label: "Surrogate ML", href: "/surrogate", icon: BrainCircuit },
    ],
  },
  {
    label: "Sistema",
    items: [{ label: "Settings", href: "/settings", icon: Settings }],
  },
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
            padding: "12px 8px",
            overflowY: "auto",
            overflowX: "hidden",
          }}
        >
          {navSections.map((section, sectionIndex) => (
            <div key={section.label} className="flex flex-col gap-0.5">
              {isCollapsed ? (
                sectionIndex > 0 && (
                  <div
                    aria-hidden="true"
                    className="mx-2 mt-3 mb-1 h-px bg-subtle"
                  />
                )
              ) : (
                <div
                  className={cn(
                    "px-[10px] pb-1 font-mono text-[9px] font-semibold uppercase tracking-[0.08em] whitespace-nowrap text-tertiary",
                    sectionIndex > 0 ? "pt-4" : "pt-0",
                  )}
                >
                  {section.label}
                </div>
              )}

              {section.items.map((item) => {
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
            </div>
          ))}
        </nav>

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
            aria-label={isCollapsed ? "Expandir barra lateral" : "Recolher barra lateral"}
            className={cn(
              "flex h-9 w-full cursor-pointer items-center gap-2 rounded-md border-none bg-transparent text-[12px] text-tertiary transition-colors duration-150 hover:bg-hover hover:text-secondary focus-visible:bg-hover focus-visible:text-secondary",
              isCollapsed ? "justify-center p-0" : "justify-start px-[10px]",
            )}
          >
            {isCollapsed ? (
              <ChevronsRight size={18} />
            ) : (
              <>
                <ChevronsLeft size={18} />
                <span style={{ flex: 1, textAlign: "left" }}>Recolher</span>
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

  const linkContent = (
    <Link
      href={item.href}
      className={cn(
        "relative flex h-9 items-center gap-2.5 overflow-hidden rounded-md text-[13px] font-medium whitespace-nowrap no-underline transition-colors duration-150",
        isCollapsed ? "justify-center p-0" : "justify-start px-[10px]",
        item.accent
          ? "text-accent"
          : isActive
          ? "text-primary"
          : "text-secondary hover:text-primary focus-visible:text-primary",
        isActive
          ? "bg-active shadow-[0_0_12px_0_var(--accent-glow)]"
          : "bg-transparent hover:bg-hover focus-visible:bg-hover",
      )}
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
        className={cn(
          "shrink-0",
          item.accent
            ? "text-accent"
            : isActive
            ? "text-primary"
            : "text-tertiary",
        )}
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
