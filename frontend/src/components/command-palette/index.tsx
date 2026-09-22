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
  BookOpen,
  LayoutDashboard,
  FlaskConical,
  Plus,
  BrainCircuit,
  LineChart,
  BarChart3,
  Database,
  Target,
  Settings,
  RefreshCw,
  Copy,
  Info,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { formatSimulationLabel } from '@/components/analysis/simulation-label';
import { useSimulations } from '@/hooks/use-simulation';
import { useDeploymentMode, type DeploymentMode } from '@/components/deployment-mode';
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
   Navigation destinations (workspaces and project information)
   ═══════════════════════════════════════════════════════════════════════════ */

interface NavDestination {
  label: string;
  href: string;
  icon: LucideIcon;
  shortcut?: string;
}

const NAV_DESTINATIONS: NavDestination[] = [
  { label: 'Home', href: '/', icon: BookOpen },
  { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, shortcut: 'G D' },
  { label: 'Simulations', href: '/simulations', icon: FlaskConical, shortcut: 'G S' },
  { label: 'New Simulation', href: '/solver', icon: Plus },
  { label: 'ML analytics', href: '/analytics', icon: BrainCircuit, shortcut: 'G A' },
  { label: 'Time Series', href: '/timeseries', icon: LineChart },
  { label: 'Sensitivity', href: '/sensitivity', icon: BarChart3 },
  { label: 'Experiments', href: '/experiments', icon: Database },
  { label: 'Optimization', href: '/optimization', icon: Target },
  { label: 'Surrogate ML', href: '/surrogate', icon: BrainCircuit },
  { label: 'Settings', href: '/settings', icon: Settings },
  { label: 'Info — project, physics and architecture', href: '/info', icon: Info },
];

const CHORD_TARGETS: Record<string, string> = {
  d: '/dashboard',
  s: '/simulations',
  a: '/analytics',
};

const CHORD_BUFFER_MS = 800;
const EXIT_DURATION_MS = 120;

const NEXT_MODE: Record<DeploymentMode, DeploymentMode> = {
  local: 'tunnel',
  tunnel: 'cloud',
  cloud: 'local',
};

/* ═══════════════════════════════════════════════════════════════════════════
   Status dot color mapping
   ═══════════════════════════════════════════════════════════════════════════ */

const statusColors: Record<SimulationStatus, string> = {
  completed: 'var(--status-success)',
  running: 'var(--status-running)',
  failed: 'var(--status-error)',
  pending: 'var(--status-queued)',
  cancelled: 'var(--status-queued)',
};

/* ═══════════════════════════════════════════════════════════════════════════
   Fuzzy match — subsequence match (case-insensitive) returning matched indices
   ═══════════════════════════════════════════════════════════════════════════ */

function fuzzyMatchIndices(query: string, text: string): number[] | null {
  if (!query) return [];
  const lowerQuery = query.toLowerCase();
  const lowerText = text.toLowerCase();
  const indices: number[] = [];
  let qi = 0;
  for (let ti = 0; ti < lowerText.length && qi < lowerQuery.length; ti++) {
    if (lowerText[ti] === lowerQuery[qi]) {
      indices.push(ti);
      qi++;
    }
  }
  return qi === lowerQuery.length ? indices : null;
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   Component
   ═══════════════════════════════════════════════════════════════════════════ */

export function CommandPalette({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const closingRef = useRef(false);
  const isOpenRef = useRef(false);
  const router = useRouter();
  const { data: simulations } = useSimulations();
  const { mode, setMode, routeLabel } = useDeploymentMode();

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  const open = useCallback(() => {
    if (closingRef.current) {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      closingRef.current = false;
      setIsClosing(false);
    }
    if (!isOpenRef.current) {
      prevFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    setIsOpen(true);
  }, []);

  const close = useCallback(() => {
    if (closingRef.current || !isOpenRef.current) return;
    closingRef.current = true;
    setIsClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      closingRef.current = false;
      setIsClosing(false);
      setIsOpen(false);
      setQuery('');
      setSelectedIndex(0);
      const prev = prevFocusRef.current;
      prevFocusRef.current = null;
      prev?.focus();
    }, EXIT_DURATION_MS);
  }, []);

  const toggle = useCallback(() => {
    if (isOpenRef.current && !closingRef.current) {
      close();
    } else {
      open();
    }
  }, [close, open]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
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

  // Global chords: G+D (dashboard), G+S (simulações), G+A (analytics)
  useEffect(() => {
    let chordStartedAt = 0;
    function handleChordKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;
      const key = e.key.toLowerCase();
      const now = Date.now();
      if (key === 'g') {
        chordStartedAt = now;
        return;
      }
      if (chordStartedAt > 0 && now - chordStartedAt <= CHORD_BUFFER_MS) {
        const dest = CHORD_TARGETS[key];
        if (dest) {
          e.preventDefault();
          router.push(dest);
        }
      }
      chordStartedAt = 0;
    }
    window.addEventListener('keydown', handleChordKeyDown);
    return () => window.removeEventListener('keydown', handleChordKeyDown);
  }, [router]);

  // Autofocus input when opened
  useEffect(() => {
    if (isOpen) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  /* ── Build command items ── */

  const items = useMemo<CommandItem[]>(() => {
    const nav: CommandItem[] = NAV_DESTINATIONS.map((dest) => ({
      id: `nav-${dest.href === '/' ? 'guide' : dest.href.slice(1)}`,
      label: dest.label,
      category: 'Navigation',
      icon: dest.icon,
      shortcut: dest.shortcut,
      onSelect: () => { router.push(dest.href); close(); },
    }));

    const sims: CommandItem[] = (simulations ?? []).map((sim) => ({
      id: `sim-${sim.id}`,
      // Dois runs do mesmo caso têm o mesmo `name`; o que os distingue é o
      // tipo de elemento e a hora (ver components/analysis/simulation-label).
      label: formatSimulationLabel(sim),
      category: 'Simulations',
      statusColor: statusColors[sim.status],
      onSelect: () => { router.push(`/simulations/${sim.id}`); close(); },
    }));

    const actions: CommandItem[] = [
      {
        id: 'action-toggle-solver',
        label: 'Switch compute mode',
        category: 'Actions',
        icon: RefreshCw,
        onSelect: () => { setMode(NEXT_MODE[mode]); close(); },
      },
      {
        id: 'action-copy-route',
        label: 'Copy backend route',
        category: 'Actions',
        icon: Copy,
        onSelect: () => {
          navigator.clipboard.writeText(routeLabel).catch(() => {});
          close();
        },
      },
    ];

    return [...nav, ...sims, ...actions];
  }, [simulations, router, close, mode, setMode, routeLabel]);

  /* ── Filter items ── */

  const filtered = useMemo(() => {
    const result: { item: CommandItem; indices: number[] }[] = [];
    for (const item of items) {
      const indices = fuzzyMatchIndices(query, item.label);
      if (indices !== null) result.push({ item, indices });
    }
    return result;
  }, [items, query]);

  // Reset selected index when results change
  useEffect(() => {
    setSelectedIndex(0);
  }, [filtered.length, query]);

  /* ── Group filtered items by category ── */

  const grouped = useMemo(() => {
    const map = new Map<string, { item: CommandItem; indices: number[] }[]>();
    const categoryOrder = ['Navigation', 'Simulations', 'Actions'];
    for (const entry of filtered) {
      const group = map.get(entry.item.category) ?? [];
      group.push(entry);
      map.set(entry.item.category, group);
    }
    const result: { category: string; entries: { item: CommandItem; indices: number[] }[] }[] = [];
    for (const cat of categoryOrder) {
      const group = map.get(cat);
      if (group && group.length > 0) {
        result.push({ category: cat, entries: group });
      }
    }
    return result;
  }, [filtered]);

  /* ── Keyboard navigation within the palette ── */

  function handleInputKeyDown(e: React.KeyboardEvent) {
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
        filtered[selectedIndex].item.onSelect();
      }
      return;
    }
  }

  /* ── Dialog-level keyboard: Esc fecha, Tab cicla (focus trap) ── */

  function handleDialogKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === 'Tab') {
      const panel = panelRef.current;
      if (!panel) return;
      const focusables = panel.querySelectorAll<HTMLElement>(
        'button, input, [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || active === panel) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        e.preventDefault();
        first.focus();
      }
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
        <>
          <style>{`
            .cp-overlay { animation: fade-in 150ms ease; }
            .cp-overlay.cp-closing { animation: cp-fade-out ${EXIT_DURATION_MS}ms ease forwards; }
            .cp-panel { animation: scale-in 150ms ease; }
            .cp-closing .cp-panel { animation: cp-scale-out ${EXIT_DURATION_MS}ms ease forwards; }
            .cp-mark { background: transparent; color: var(--accent-primary); font-weight: 600; }
            @keyframes cp-fade-out {
              from { opacity: 1; }
              to { opacity: 0; }
            }
            @keyframes cp-scale-out {
              from { opacity: 1; transform: scale(1); }
              to { opacity: 0; transform: scale(0.97); }
            }
          `}</style>

          {/* Overlay */}
          <div
            className={isClosing ? 'cp-overlay cp-closing' : 'cp-overlay'}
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
            }}
          >
            {/* Palette container */}
            <div
              ref={panelRef}
              className="cp-panel"
              role="dialog"
              aria-modal="true"
              aria-label="Command palette"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={handleDialogKeyDown}
              style={{
                width: '100%',
                maxWidth: 560,
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-xl)',
                boxShadow: 'var(--shadow-lg)',
                overflow: 'hidden',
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
                  placeholder="Type a command or search…"
              aria-label="Search commands"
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
              No results.
                  </div>
                )}

                {grouped.map(({ category, entries }) => (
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
                    {entries.map(({ item, indices }) => {
                      flatIndex++;
                      const isSelected = flatIndex === selectedIndex;
                      const currentFlatIndex = flatIndex;

                      return (
                        <ResultItem
                          key={item.id}
                          item={item}
                          indices={indices}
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
        </>
      )}
    </CommandPaletteContext.Provider>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   Highlighted label — <mark> nos caracteres casados pelo fuzzy
   ═══════════════════════════════════════════════════════════════════════════ */

function HighlightedLabel({ label, indices }: { label: string; indices: number[] }) {
  if (indices.length === 0) return <>{label}</>;
  const matched = new Set(indices);
  const nodes: ReactNode[] = [];
  let buffer = '';
  let bufferMarked = matched.has(0);
  for (let i = 0; i < label.length; i++) {
    const isMarked = matched.has(i);
    if (isMarked === bufferMarked) {
      buffer += label[i];
    } else {
      nodes.push(
        bufferMarked ? (
          <mark key={`m-${nodes.length}`} className="cp-mark">{buffer}</mark>
        ) : (
          buffer
        ),
      );
      buffer = label[i];
      bufferMarked = isMarked;
    }
  }
  nodes.push(
    bufferMarked ? (
      <mark key={`m-${nodes.length}`} className="cp-mark">{buffer}</mark>
    ) : (
      buffer
    ),
  );
  return <>{nodes}</>;
}

/* ═══════════════════════════════════════════════════════════════════════════
   Result Item
   ═══════════════════════════════════════════════════════════════════════════ */

function ResultItem({
  item,
  indices,
  isSelected,
  onSelect,
  onHover,
}: {
  item: CommandItem;
  indices: number[];
  isSelected: boolean;
  onSelect: () => void;
  onHover: () => void;
}) {
  const Icon = item.icon;

  return (
    <button
      data-selected={isSelected}
      data-liquid=""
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
        // `translate`, nao `transform`: e a propriedade em que o material
        // (globals.css §9) escreve a elasticidade. Este estilo inline vence a
        // assinatura de movimento do material, entao a propriedade tem de ser
        // reconduzida aqui — unico lugar do app, e a causa e o estilo inline
        // herdado deste componente.
        transition:
          'background 150ms, border-color 150ms, translate var(--duration-fast) var(--ease-out-instrument)',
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
        <HighlightedLabel label={item.label} indices={indices} />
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
