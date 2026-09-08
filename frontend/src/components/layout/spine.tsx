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
  Info,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Mark } from "@/components/ui/mark";
import { cn } from "@/lib/utils";
import { navigateWithTransition } from "@/lib/view-transition";

/**
 * A espinha: coluna de navegação primária da Sala de Controle (spec §4.4).
 *
 * Oito modos + engrenagem no rodapé. Os modos espelham as seções "Operação" e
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
  showLabel?: boolean;
}

const MODES: ModeItem[] = [
  { label: "Home", href: "/", icon: BookOpen },
  { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
  { label: "Simulations", href: "/simulations", icon: FlaskConical },
  { label: "New simulation", href: "/solver", icon: Plus, accent: true },
  { label: "ML analytics", href: "/analytics", icon: BrainCircuit },
  { label: "Time series", href: "/timeseries", icon: LineChart },
  { label: "Sensitivity", href: "/sensitivity", icon: BarChart3 },
  { label: "Info", href: "/info", icon: Info, showLabel: true },
];

const SETTINGS: ModeItem = { label: "Settings", href: "/settings", icon: Settings };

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
        aria-label="Modes"
        style={{ width: "var(--spine-width)" }}
        className="flex h-full shrink-0 flex-col items-center border-r border-default bg-transparent py-3"
      >
        <div className="mb-2 flex h-8 w-full items-center justify-center">
          {/* A marca é a silhueta real do campo de Volve, extrudada em três
              camadas (`components/ui/mark.tsx`). Substituiu o hexágono de
              contorno que vivia aqui: ele era desenho genérico, e este produto
              não desenha nada que o dado não sustente. 18px é a medida da
              espinha — a mesma dos ícones de modo, para que a coluna leia como
              uma coluna. */}
          <Mark size={18} />
        </div>

        {/* `w-full` aqui e o que faz o `w-full` dos links funcionar. Sem ele
            a cadeia era: <nav> de 46px com `items-center` -> esta coluna NAO
            estica, encolhe ao conteudo (18px, a largura do icone) -> cada
            link, mesmo declarando `w-full`, resolvia para 18px. Medido na
            tela: alvo de clique 18x44 (abaixo do minimo de 36px do projeto) e
            a barra do item ativo, que e `left-0` DO LINK, nascia em x=13,5 —
            exatamente onde o icone comeca, sobrepondo-o. Um calculo sobre o
            layout pretendido nao pega isso; so a medicao no navegador. */}
        <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto overflow-x-hidden">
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
          /* Camada LEVE do material, nunca `"surface"`: a camada forte abre
             `backdrop-filter` proprio, e sete icones com desfoque proprio
             seriam sete regioes permanentes de desfoque por cima do <canvas>
             WebGL do palco. Medido: existir dentro de regiao de desfoque
             triplica o custo por elemento (+0,047 ms contra +0,015 ms fora).
             O anel de foco ja usa `-outline-offset-2`, isto e, desenha para
             DENTRO, entao o recorte do material nao o come. */
          data-liquid=""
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
            mode.showLabel && "flex-col gap-0.5",
            // Foco por `outline`: o item ativo já é `text-primary`, então mudar
            // só a cor do texto deixaria o foco de teclado invisível justo nele.
            "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--accent-primary)]",
            // A marca do modo ativo é o slot inteiro levemente aceso — pinta
            // ATRÁS do ícone (é o fundo do próprio link), não por cima dele.
            active && "bg-accent-subtle",
            mode.accent
              ? "text-accent"
              : active
                ? "text-primary"
                : "text-tertiary hover:text-secondary focus-visible:text-secondary",
          )}
        >
          {active && (
            /* Barra do modo atual. Medido: a espinha tem 46px e 1px de borda
               direita, logo 45px de conteúdo; o ícone tem 18px centrado, então
               sua caixa começa em x=13,5px — 11,5px depois da barra. O brilho
               anterior (`0 0 10px`) tinha σ=5px e caixa de pintura até x=12px,
               encostando no ícone com uma névoa teal que, por ser `absolute`,
               pintava POR CIMA do svg (que é estático); e o pior: espalhada por
               10px, a barra de 2px só chegava a 3,5% de alfa no pico — borrava
               sem sequer brilhar. Agora são 3px de barra sólida com `0 0 4px`
               (σ=2px, caixa de pintura até x=7px, 6,5px de folga até o ícone,
               pico de 12% de alfa): o brilho não alcança o ícone e o indicador
               ficou mais legível, não menos. */
            <span
              aria-hidden="true"
              className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-accent shadow-[0_0_4px_0_var(--accent-glow)]"
            />
          )}
          <Icon size={18} strokeWidth={active ? 2.25 : 1.75} className="shrink-0" />
          {mode.showLabel && <span className="text-[10px] leading-none">{mode.label}</span>}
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
