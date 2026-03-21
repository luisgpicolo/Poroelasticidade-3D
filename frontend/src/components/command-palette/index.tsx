'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  LayoutDashboard,
  FlaskConical,
  BrainCircuit,
  Settings,
  Plus,
  PanelLeft,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useSimulations } from '@/hooks/use-simulation';
import { useSidebar } from '@/app/providers';
import type { SimulationStatus } from '@/types/simulation';

/* ═══════════════════════════════════════════════════════════════════════════
   Context + Hook
   ═══════════════════════════════════════════════════════════════════════════ */

interface CommandPaletteContextValue {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
}

const CommandPaletteContext = createContext<CommandPaletteContextValue | null>(null);

export function useCommandPalette(): CommandPaletteContextValue {
  const ctx = useContext(CommandPaletteContext);
  if (!ctx) throw new Error('useCommandPalette must be used within <CommandPalette>');
  return ctx;
}

/* ═══════════════════════════════════════════════════════════════════════════
   Types
   ═══════════════════════════════════════════════════════════════════════════ */

interface CommandItem {
  id: string;
  label: string;
  category: string;
  icon?: LucideIcon;
  shortcut?: string;
  statusColor?: string;
  onSelect: () => void;
}

/* ═══════════════════════════════════════════════════════════════════════════
   Status dot color mapping
   ═══════════════════════════════════════════════════════════════════════════ */

const statusColors: Record<SimulationStatus, string> = {
  completed: 'var(--status-success)',
  running: 'var(--status-running)',
  failed: 'var(--status-error)',
  pending: 'var(--status-queued)',
};

/* ═══════════════════════════════════════════════════════════════════════════
   Fuzzy match — simple substring match (case-insensitive)
   ═══════════════════════════════════════════════════════════════════════════ */

function fuzzyMatch(query: string, text: string): boolean {
  if (!query) return true;
  const lowerQuery = query.toLowerCase();
  const lowerText = text.toLowerCase();
  // Match if all query characters appear in order
  let qi = 0;
  for (let ti = 0; ti < lowerText.length && qi < lowerQuery.length; ti++) {
    if (lowerText[ti] === lowerQuery[qi]) qi++;
  }
  return qi === lowerQuery.length;
}

/* ═══════════════════════════════════════════════════════════════════════════
   Component
   ═══════════════════════════════════════════════════════════════════════════ */

export function CommandPalette({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const { data: simulations } = useSimulations();
  const { toggle: toggleSidebar } = useSidebar();

  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => {
    setIsOpen(false);
    setQuery('');
    setSelectedIndex(0);
  }, []);
  const toggle = useCallback(() => {
    setIsOpen((prev) => {
      if (prev) {
        setQuery('');
        setSelectedIndex(0);
      }
      return !prev;
    });
  }, []);

  // Global Cmd+K / Ctrl+K listener
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        toggle();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggle]);

  // Autofocus input when opened
  useEffect(() => {
    if (isOpen) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  /* ── Build command items ── */

  const items = useMemo<CommandItem[]>(() => {
    const nav: CommandItem[] = [
      {
        id: 'nav-dashboard',
        label: 'Dashboard',
        category: 'Navigation',
        icon: LayoutDashboard,
        shortcut: 'G D',
        onSelect: () => { router.push('/'); close(); },
      },
      {
        id: 'nav-simulations',
        label: 'Simulations',
        category: 'Navigation',
        icon: FlaskConical,
        shortcut: 'G S',
        onSelect: () => { router.push('/simulations'); close(); },
      },
      {
        id: 'nav-analytics',
        label: 'Analytics',
        category: 'Navigation',
        icon: BrainCircuit,
        shortcut: 'G A',
        onSelect: () => { router.push('/analytics'); close(); },
      },
      {
        id: 'nav-settings',
        label: 'Settings',
        category: 'Navigation',
        icon: Settings,
        shortcut: 'G ,',
        onSelect: () => { router.push('/settings'); close(); },
      },
    ];

    const sims: CommandItem[] = (simulations ?? []).map((sim) => ({
      id: `sim-${sim.id}`,
      label: sim.name,
      category: 'Simulations',
      statusColor: statusColors[sim.status],
      onSelect: () => { router.push(`/simulations/${sim.id}`); close(); },
    }));

    const actions: CommandItem[] = [
      {
        id: 'action-new-sim',
        label: 'New Simulation',
        category: 'Actions',
        icon: Plus,
        shortcut: 'N',
        onSelect: () => { router.push('/simulations/new'); close(); },
      },
      {
        id: 'action-toggle-sidebar',
        label: 'Toggle Sidebar',
        category: 'Actions',
        icon: PanelLeft,
        shortcut: '[',
        onSelect: () => { toggleSidebar(); close(); },
      },
    ];

    return [...nav, ...sims, ...actions];
  }, [simulations, router, close, toggleSidebar]);

  /* ── Filter items ── */

  const filtered = useMemo(
    () => items.filter((item) => fuzzyMatch(query, item.label)),
    [items, query],
  );

  // Reset selected index when results change
  useEffect(() => {
    setSelectedIndex(0);
  }, [filtered.length, query]);

  /* ── Group filtered items by category ── */

  const grouped = useMemo(() => {
    const map = new Map<string, CommandItem[]>();
    const categoryOrder = ['Navigation', 'Simulations', 'Actions'];
    for (const item of filtered) {
      const group = map.get(item.category) ?? [];
      group.push(item);
      map.set(item.category, group);
    }
    const result: { category: string; items: CommandItem[] }[] = [];
    for (const cat of categoryOrder) {
      const group = map.get(cat);
      if (group && group.length > 0) {
        result.push({ category: cat, items: group });
      }
    }
    return result;
  }, [filtered]);

  /* ── Keyboard navigation within the palette ── */

  function handleInputKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % Math.max(filtered.length, 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + filtered.length) % Math.max(filtered.length, 1));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[selectedIndex]) {
        filtered[selectedIndex].onSelect();
      }
      return;
    }
  }

  // Scroll selected item into view
  useEffect(() => {
    if (!listRef.current) return;
    const el = listRef.current.querySelector('[data-selected="true"]');
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  /* ── Flat index tracker for rendering ── */

  let flatIndex = -1;

  const ctxValue = useMemo<CommandPaletteContextValue>(
    () => ({ isOpen, open, close, toggle }),
    [isOpen, open, close, toggle],
  );

  return (
    <CommandPaletteContext.Provider value={ctxValue}>
      {children}

      {isOpen && (
        /* Overlay */
        <div
          onClick={close}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            background: 'var(--bg-overlay)',
            backdropFilter: 'blur(4px)',
            WebkitBackdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'center',
            paddingTop: '20vh',
            animation: 'fade-in 150ms ease',
          }}
        >
          {/* Palette container */}
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 560,
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-xl)',
              boxShadow: 'var(--shadow-lg)',
              overflow: 'hidden',
              animation: 'scale-in 150ms ease',
            }}
          >
            {/* Search input area */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                height: 48,
                padding: '0 16px',
                gap: 10,
                borderBottom: '1px solid var(--border-subtle)',
              }}
            >
              <Search
                size={16}
                style={{ flexShrink: 0, color: 'var(--text-tertiary)' }}
              />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="Type a command or search..."
                style={{
                  flex: 1,
                  height: '100%',
                  background: 'transparent',
                  border: 'none',
                  outline: 'none',
                  fontSize: 16,
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--font-sans)',
                }}
              />
              <kbd
                style={{
                  flexShrink: 0,
                  fontSize: 10,
                  fontFamily: 'var(--font-mono)',
                  color: 'var(--text-disabled)',
                  background: 'var(--bg-base)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '2px 6px',
                  lineHeight: '16px',
                }}
              >
                ESC
              </kbd>
            </div>

            {/* Results list */}
            <div
              ref={listRef}
              style={{
                maxHeight: 320,
                overflowY: 'auto',
                padding: '8px 0',
              }}
            >
              {grouped.length === 0 && (
                <div
                  style={{
                    padding: '24px 16px',
                    textAlign: 'center',
                    fontSize: 13,
                    color: 'var(--text-tertiary)',
                  }}
                >
                  No results found.
                </div>
              )}

              {grouped.map(({ category, items: groupItems }) => (
                <div key={category}>
                  {/* Section header */}
                  <div
                    style={{
                      padding: '8px 16px 4px',
                      fontSize: 10,
                      fontWeight: 600,
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em',
                      color: 'var(--text-tertiary)',
                    }}
                  >
                    {category}
                  </div>

                  {/* Items */}
                  {groupItems.map((item) => {
                    flatIndex++;
                    const isSelected = flatIndex === selectedIndex;
                    const currentFlatIndex = flatIndex;

                    return (
                      <ResultItem
                        key={item.id}
                        item={item}
                        isSelected={isSelected}
                        onSelect={item.onSelect}
                        onHover={() => setSelectedIndex(currentFlatIndex)}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </CommandPaletteContext.Provider>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   Result Item
   ═══════════════════════════════════════════════════════════════════════════ */

function ResultItem({
  item,
  isSelected,
  onSelect,
  onHover,
}: {
  item: CommandItem;
  isSelected: boolean;
  onSelect: () => void;
  onHover: () => void;
}) {
  const Icon = item.icon;

  return (
    <button
      data-selected={isSelected}
      onClick={onSelect}
      onMouseEnter={onHover}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        width: '100%',
        height: 40,
        padding: '0 16px',
        border: 'none',
        borderLeft: isSelected ? '2px solid var(--accent-primary)' : '2px solid transparent',
        background: isSelected ? 'var(--bg-active)' : 'transparent',
        color: 'var(--text-primary)',
        cursor: 'pointer',
        transition: 'background 150ms, border-color 150ms',
        fontFamily: 'var(--font-sans)',
        textAlign: 'left',
      }}
    >
      {/* Icon or status dot */}
      {Icon ? (
        <Icon size={16} style={{ flexShrink: 0, color: 'var(--text-tertiary)' }} />
      ) : item.statusColor ? (
        <span
          style={{
            flexShrink: 0,
            width: 8,
            height: 8,
            borderRadius: '50%',
            background: item.statusColor,
            marginLeft: 4,
            marginRight: 4,
          }}
        />
      ) : null}

      {/* Label */}
      <span
        style={{
          flex: 1,
          fontSize: 13,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {item.label}
      </span>

      {/* Shortcut badge */}
      {item.shortcut && (
        <kbd
          style={{
            flexShrink: 0,
            fontSize: 10,
            fontFamily: 'var(--font-mono)',
            color: 'var(--text-tertiary)',
            background: 'var(--bg-base)',
            borderRadius: 'var(--radius-sm)',
            padding: '1px 6px',
            lineHeight: '16px',
          }}
        >
          {item.shortcut}
        </kbd>
      )}
    </button>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   Default export
   ═══════════════════════════════════════════════════════════════════════════ */

export default CommandPalette;
