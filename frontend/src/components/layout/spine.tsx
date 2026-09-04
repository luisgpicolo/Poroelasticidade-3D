"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as Tooltip from "@radix-ui/react-tooltip";
import {
  BookOpen,
  LayoutDashboard,
  FlaskConical,
  Plus,
  BrainCircuit,
  LineChart,
  BarChart3,
  Settings,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { navigateWithTransition } from "@/lib/view-transition";

/**
 * A espinha: coluna de navegação primária da Sala de Controle (spec §4.4).
 *
 * Sete modos + engrenagem no rodapé. Os sete espelham as seções "Operação" e
 * "Análise" da sidebar anterior (`app-shell`/`sidebar.tsx`) — a seção
 * "ML & Otimização" (Experimentos, Otimização, Surrogate ML) migra para os
 * chips de modo da barra de comando (spec §4.4: "Campo · Sondas · Surrogate ·
 * Sobol"), que é objeto de uma tarefa futura; aqui ela fica acessível apenas
 * por deep-link até essa barra existir.
 */

interface ModeItem {
  label: string;
  href: string;
  icon: LucideIcon;
  accent?: boolean;
}

const MODES: ModeItem[] = [
  { label: "Guia da Plataforma", href: "/", icon: BookOpen },
  { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
  { label: "Simulações", href: "/simulations", icon: FlaskConical },
  { label: "Nova Simulação", href: "/solver", icon: Plus, accent: true },
  { label: "Analytics", href: "/analytics", icon: BrainCircuit },
  { label: "Séries Temporais", href: "/timeseries", icon: LineChart },
  { label: "Sensibilidade", href: "/sensitivity", icon: BarChart3 },
];

const SETTINGS: ModeItem = { label: "Configurações", href: "/settings", icon: Settings };

/** Ativo em `/x` cobre `/x` e `/x/algo`, exceto a raiz (só ativa em `/` exata). */
function isModeActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Spine() {
  const pathname = usePathname();

  return (
    <Tooltip.Provider delayDuration={300} skipDelayDuration={0}>
      <nav
        aria-label="Modos"
        style={{ width: "var(--spine-width)" }}
        className="flex h-full shrink-0 flex-col items-center border-r border-default bg-transparent py-3"
      >
        <div className="mb-2 flex h-8 w-full items-center justify-center">
          <SpineMark />
        </div>

        <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto overflow-x-hidden">
          {MODES.map((mode) => (
            <ModeButton key={mode.href} mode={mode} active={isModeActive(pathname, mode.href)} />
          ))}
        </div>

        <div className="mt-2 flex w-full flex-col items-center border-t border-subtle pt-2">
          <ModeButton mode={SETTINGS} active={isModeActive(pathname, SETTINGS.href)} />
        </div>
      </nav>
    </Tooltip.Provider>
  );
}

function ModeButton({ mode, active }: { mode: ModeItem; active: boolean }) {
  const Icon = mode.icon;
  const router = useRouter();

  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <Link
          href={mode.href}
          aria-current={active ? "page" : undefined}
          aria-label={mode.label}
          onClick={(e) => {
            // Deixa o navegador cuidar de nova aba / nova janela / botão do
            // meio; só intercepta o clique primário de navegação in-page.
            if (e.defaultPrevented || e.button !== 0) return;
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            navigateWithTransition(() => router.push(mode.href));
          }}
          className={cn(
            "relative flex h-11 w-full items-center justify-center no-underline transition-colors duration-150",
            mode.accent
              ? "text-accent"
              : active
                ? "text-primary"
                : "text-tertiary hover:text-secondary focus-visible:text-secondary",
          )}
        >
          {active && (
            <span
              aria-hidden="true"
              className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-accent shadow-[0_0_10px_0_var(--accent-glow)]"
            />
          )}
          <Icon size={18} strokeWidth={active ? 2.25 : 1.75} className="shrink-0" />
        </Link>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="right"
          sideOffset={10}
          className="z-50 rounded-md border border-default bg-elevated px-2.5 py-1 text-[12px] font-medium text-primary shadow-lg"
        >
          {mode.label}
          <Tooltip.Arrow className="fill-elevated" width={8} height={4} />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** Marca hexagonal minimalista — identidade da espinha (topo da coluna). */
function SpineMark() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2L21.5 7.5V16.5L12 22L2.5 16.5V7.5L12 2Z"
        stroke="var(--accent-primary)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="1.5" fill="var(--accent-primary)" />
    </svg>
  );
}
