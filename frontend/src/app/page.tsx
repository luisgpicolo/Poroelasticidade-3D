"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { LucideIcon } from "lucide-react";
import {
  FlaskConical,
  Play,
  Box,
  BrainCircuit,
  BarChart3,
  Target,
  LineChart,
  ChevronDown,
  ChevronUp,
  ArrowRight,
  Layers,
  Zap,
  Database,
  Eye,
  BookOpen,
  HelpCircle,
} from "lucide-react";
import { Drilldown, DrilldownSection } from "@/components/ui/drilldown";
import { useDeploymentMode } from "@/components/deployment-mode";
import {
  ReservoirHero,
  usePrefersReducedMotion,
} from "@/components/hero/reservoir-hero";
import { MicroLabel } from "@/components/ui/hud";
import { cn } from "@/lib/utils";
import { useStageIntent } from "@/hooks/use-stage-intent";
import pkg from "../../package.json";

/* ═══════════════════════════════════════════════════════════════════════════
   Types
   ═══════════════════════════════════════════════════════════════════════════ */

interface FlowStep {
  id: string;
  icon: LucideIcon;
  title: string;
  subtitle: string;
  description: string;
  href: string;
  color: string;
}

interface PlatformModule {
  icon: LucideIcon;
  title: string;
  description: string;
  href: string;
  tag: string;
  tagColor: string;
}

/* ═══════════════════════════════════════════════════════════════════════════
   Data
   ═══════════════════════════════════════════════════════════════════════════ */

const FLOW_STEPS: FlowStep[] = [
  {
    id: "configure",
    icon: FlaskConical,
    title: "Configurar",
    subtitle: "Parâmetros",
    description: "Imagine que você vai construir um modelo de um reservatório de petróleo. Aqui você define o 'cenário': qual o tamanho do bloco de rocha, que tipo de rocha é (arenito, calcário, folhelho), qual fluido está nos poros (água, óleo), e quanta pressão está sendo aplicada. É como montar o tabuleiro antes de jogar.",
    href: "/solver",
    color: "var(--accent-primary)",
  },
  {
    id: "simulate",
    icon: Play,
    title: "Simular",
    subtitle: "FEM Solver",
    description: "O solver resolve as equações de Biot — que descrevem como a rocha deforma e o fluido escoa ao mesmo tempo. Imagine apertar uma esponja molhada: a água sai enquanto a esponja comprime. O FEniCSx faz esse cálculo em 3D dividindo o bloco em milhares de pequenos pedaços (elementos finitos). Se o FEniCSx não estiver disponível, usamos a solução analítica de Terzaghi (1D, mais simples mas exata).",
    href: "/solver",
    color: "var(--status-success)",
  },
  {
    id: "visualize",
    icon: Box,
    title: "Visualizar 3D",
    subtitle: "Three.js",
    description: "Após a simulação, você pode explorar os resultados em 3D: campos de cores mostram onde a pressão é maior (vermelho), onde o deslocamento é mais intenso, e onde as tensões estão críticas. Use o mouse para rotacionar, zoom e pan. A timeline permite ver a evolução ao longo do tempo — como a pressão dissipa e a rocha consolida.",
    href: "/simulations",
    color: "var(--status-running)",
  },
  {
    id: "surrogate",
    icon: BrainCircuit,
    title: "Surrogate",
    subtitle: "ML Models",
    description: "Cada simulação FEM pode levar minutos ou horas. Modelos surrogate são 'atalhos inteligentes' — treinamos redes neurais e modelos estatísticos nos resultados do FEM, e eles conseguem prever o resultado de NOVAS configurações em milissegundos (10.000x mais rápido). É como ter um 'oráculo' que aprendeu o padrão.",
    href: "/surrogate",
    color: "var(--status-warning)",
  },
  {
    id: "sensitivity",
    icon: BarChart3,
    title: "Sensibilidade",
    subtitle: "Sobol",
    description: "Nem todos os parâmetros importam igualmente. A análise de sensibilidade responde: 'se eu mudar a permeabilidade em 10%, quanto o resultado muda?' Usamos índices Sobol que decompõem a variância total em contribuições de cada parâmetro. Resultado: você sabe exatamente onde focar seus esforços.",
    href: "/sensitivity",
    color: "var(--accent-warm)",
  },
  {
    id: "optimize",
    icon: Target,
    title: "Otimizar",
    subtitle: "Bayesiana",
    description: "Dado que você quer minimizar o deslocamento e o tempo de consolidação, quais valores de E, k, nu, alpha e phi usar? A otimização bayesiana explora o espaço de parâmetros de forma inteligente (não aleatória), encontrando as melhores configurações com o menor número de simulações possível.",
    href: "/optimization",
    color: "var(--status-warning)",
  },
];

const PLATFORM_MODULES: PlatformModule[] = [
  {
    icon: Layers,
    title: "Solver FEM",
    description: "FEniCSx/DOLFINx resolve as equações acopladas de Biot em 3D. Suporta 4 tipos de elementos (Tet4, Tet10, Hex8, Hex27) com fallback analítico Terzaghi.",
    href: "/solver",
    tag: "FEniCSx",
    tagColor: "var(--status-success)",
  },
  {
    icon: BrainCircuit,
    title: "Modelos Surrogate",
    description: "5 modelos de ML (Gaussian Process, MLP, Random Forest, FNO, PINN) substituem o solver FEM com speedup superior a 10.000x.",
    href: "/surrogate",
    tag: "5 modelos",
    tagColor: "var(--status-warning)",
  },
  {
    icon: BarChart3,
    title: "Sensibilidade Global",
    description: "Índices Sobol (S1 e ST) com decomposição de variância via SALib. Identifica quais parâmetros mais impactam o resultado.",
    href: "/sensitivity",
    tag: "Sobol",
    tagColor: "var(--accent-warm)",
  },
  {
    icon: Target,
    title: "Otimização Bayesiana",
    description: "Optuna com TPE e NSGA-II para otimização single e multi-objetivo. Visualização de frentes de Pareto e importância de parâmetros.",
    href: "/optimization",
    tag: "Optuna",
    tagColor: "var(--status-warning)",
  },
  {
    icon: LineChart,
    title: "Séries Temporais",
    description: "Previsão de consolidação com LSTM e SARIMAX. Gráficos de forecast com intervalos de confiança.",
    href: "/timeseries",
    tag: "LSTM",
    tagColor: "var(--accent-primary)",
  },
  {
    icon: Eye,
    title: "Visualização 3D",
    description: "Viewer interativo com Three.js / React Three Fiber. Campos de cores, timeline scrubber, probe lines e animação temporal.",
    href: "/simulations",
    tag: "Three.js",
    tagColor: "var(--status-running)",
  },
];

/* ═══════════════════════════════════════════════════════════════════════════
   Sub-components
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Repassa a cor do item por variável CSS.
 *
 * O acento de cada card vem do dado (`step.color`, `item.color`, `mod.tagColor`),
 * e o Tailwind resolve classe em build — não existe utilitário para um valor que
 * só aparece em runtime. A cor entra como custom property e as classes a leem por
 * `[color:var(--card-accent)]`. É o único inline que sobra, e carrega só o que é
 * de fato dinâmico.
 *
 * `soft` é a mesma cor rebaixada por `color-mix`, calculada aqui em vez de dentro
 * de um valor arbitrário do Tailwind, para não depender do parser de vírgulas.
 */
function accentVars(color: string, softPct: number): CSSProperties {
  return {
    "--card-accent": color,
    "--card-accent-soft": `color-mix(in srgb, ${color} ${softPct}%, transparent)`,
  } as CSSProperties;
}

function FlowCard({ step, index, expanded, onToggle }: {
  step: FlowStep;
  index: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const Icon = step.icon;
  return (
    <div
      className="flex min-w-[140px] flex-1 flex-col items-center animate-[slide-up_400ms_ease_both]"
      style={{ ...accentVars(step.color, 27), animationDelay: `${index * 80}ms` }}
    >
      {/* Node */}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        data-liquid=""
        className={cn(
          "flex h-[72px] w-[72px] cursor-pointer items-center justify-center rounded-xl bg-surface",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--card-accent)]",
          expanded
            ? "border-2 border-[color:var(--card-accent)] shadow-[var(--shadow-glow)]"
            : "border border-default hover:border-strong",
        )}
      >
        <Icon size={28} className="text-[color:var(--card-accent)]" />
      </button>

      {/* Step number */}
      <MicroLabel className="mt-3 font-semibold">PASSO {index + 1}</MicroLabel>

      {/* Title */}
      <div className="mt-0.5 text-center text-[length:var(--text-md)] font-semibold text-primary">
        {step.title}
      </div>

      {/* Subtitle */}
      <div className="mt-0.5 font-mono text-[length:var(--text-xs)] text-[color:var(--card-accent)]">
        {step.subtitle}
      </div>

      {/* Expandable description */}
      {expanded && (
        <div className="mt-3 max-w-[220px] animate-[scale-in_200ms_ease_both] rounded-lg border border-subtle bg-elevated px-4 py-3">
          <p className="text-[length:var(--text-sm)] leading-normal text-secondary">{step.description}</p>
          <Link
            href={step.href}
            className="mt-2 inline-flex min-h-9 items-center gap-1 text-[length:var(--text-sm)] font-medium text-[color:var(--card-accent)] no-underline hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--card-accent)]"
          >
            Abrir <ArrowRight size={12} />
          </Link>
        </div>
      )}
    </div>
  );
}

function SpecReadout() {
  const { solverLabel } = useDeploymentMode();
  const [simCount, setSimCount] = useState<number | null>(null);

  useEffect(() => {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem("poro3d_sim_ids") ?? "[]");
      setSimCount(Array.isArray(ids) ? ids.length : 0);
    } catch {
      setSimCount(0);
    }
  }, []);

  const rows = [
    { label: "Versão", value: `v${pkg.version}` },
    { label: "Solver ativo", value: solverLabel },
    { label: "Simulações locais", value: simCount === null ? "—" : String(simCount) },
    { label: "Elementos", value: "TET4 · TET10 · HEX8 · HEX27" },
  ];

  return (
    <div className="overflow-hidden rounded-lg border border-subtle bg-surface font-mono">
      {rows.map((row, i) => (
        <div
          key={row.label}
          className={cn(
            "flex items-baseline justify-between gap-4 px-4 py-3",
            i > 0 && "border-t border-subtle",
          )}
        >
          <MicroLabel className="font-semibold whitespace-nowrap">{row.label}</MicroLabel>
          <span className="text-right text-[length:var(--text-sm)] tabular-nums text-primary">{row.value}</span>
        </div>
      ))}
    </div>
  );
}

function ArchitectureDiagram() {
  return (
    <div className="overflow-x-auto py-2">
      <svg
        viewBox="0 0 900 340"
        fill="none"
        className="mx-auto block w-full max-w-[900px]"
      >
        {/* ── Row 1: Frontend → API → Worker → Solver ── */}

        {/* Frontend */}
        <rect x="20" y="30" width="160" height="70" rx="8" fill="var(--bg-elevated)" stroke="var(--accent-primary)" strokeWidth="1.5" />
        <text x="100" y="58" textAnchor="middle" fill="var(--text-primary)" fontSize="13" fontWeight="600">Frontend</text>
        <text x="100" y="78" textAnchor="middle" fill="var(--text-tertiary)" fontSize="10" fontFamily="monospace">Next.js 15 + React 19</text>

        {/* Arrow 1 */}
        <line x1="180" y1="65" x2="230" y2="65" stroke="var(--border-strong)" strokeWidth="1.5" markerEnd="url(#arrowhead)" />

        {/* API */}
        <rect x="230" y="30" width="160" height="70" rx="8" fill="var(--bg-elevated)" stroke="var(--status-success)" strokeWidth="1.5" />
        <text x="310" y="58" textAnchor="middle" fill="var(--text-primary)" fontSize="13" fontWeight="600">API REST</text>
        <text x="310" y="78" textAnchor="middle" fill="var(--text-tertiary)" fontSize="10" fontFamily="monospace">FastAPI + WebSocket</text>

        {/* Arrow 2 */}
        <line x1="390" y1="65" x2="440" y2="65" stroke="var(--border-strong)" strokeWidth="1.5" markerEnd="url(#arrowhead)" />

        {/* Celery Worker */}
        <rect x="440" y="30" width="160" height="70" rx="8" fill="var(--bg-elevated)" stroke="var(--status-warning)" strokeWidth="1.5" />
        <text x="520" y="58" textAnchor="middle" fill="var(--text-primary)" fontSize="13" fontWeight="600">Celery Worker</text>
        <text x="520" y="78" textAnchor="middle" fill="var(--text-tertiary)" fontSize="10" fontFamily="monospace">Fila de Tarefas</text>

        {/* Arrow 3 */}
        <line x1="600" y1="65" x2="650" y2="65" stroke="var(--border-strong)" strokeWidth="1.5" markerEnd="url(#arrowhead)" />

        {/* Solver */}
        <rect x="650" y="30" width="180" height="70" rx="8" fill="var(--bg-elevated)" stroke="var(--status-running)" strokeWidth="1.5" />
        <text x="740" y="58" textAnchor="middle" fill="var(--text-primary)" fontSize="13" fontWeight="600">FEniCSx Solver</text>
        <text x="740" y="78" textAnchor="middle" fill="var(--text-tertiary)" fontSize="10" fontFamily="monospace">Biot 3D + Terzaghi</text>

        {/* ── Row 2: Redis (center) ── */}
        <rect x="350" y="140" width="160" height="60" rx="8" fill="var(--bg-elevated)" stroke="var(--status-error)" strokeWidth="1.5" />
        <text x="430" y="166" textAnchor="middle" fill="var(--text-primary)" fontSize="13" fontWeight="600">Redis</text>
        <text x="430" y="182" textAnchor="middle" fill="var(--text-tertiary)" fontSize="10" fontFamily="monospace">Cache + Pub/Sub</text>

        {/* Vertical arrows to Redis */}
        <line x1="310" y1="100" x2="390" y2="140" stroke="var(--border-strong)" strokeWidth="1" strokeDasharray="4 4" />
        <line x1="520" y1="100" x2="470" y2="140" stroke="var(--border-strong)" strokeWidth="1" strokeDasharray="4 4" />
        <line x1="740" y1="100" x2="510" y2="145" stroke="var(--border-strong)" strokeWidth="1" strokeDasharray="4 4" />

        {/* ── Row 3: WebSocket → Viewer 3D, ML Pipeline → Analytics ── */}

        {/* WebSocket */}
        <line x1="350" y1="170" x2="120" y2="250" stroke="var(--accent-primary)" strokeWidth="1.5" strokeDasharray="6 3" />

        {/* Viewer 3D */}
        <rect x="20" y="240" width="180" height="70" rx="8" fill="var(--bg-elevated)" stroke="var(--accent-primary)" strokeWidth="1.5" />
        <text x="110" y="268" textAnchor="middle" fill="var(--text-primary)" fontSize="13" fontWeight="600">Viewer 3D</text>
        <text x="110" y="288" textAnchor="middle" fill="var(--text-tertiary)" fontSize="10" fontFamily="monospace">Three.js + WebSocket</text>

        {/* ML label */}
        <line x1="510" y1="170" x2="510" y2="240" stroke="var(--status-warning)" strokeWidth="1.5" markerEnd="url(#arrowhead-warn)" />

        {/* ML Pipeline */}
        <rect x="420" y="240" width="180" height="70" rx="8" fill="var(--bg-elevated)" stroke="var(--status-warning)" strokeWidth="1.5" />
        <text x="510" y="268" textAnchor="middle" fill="var(--text-primary)" fontSize="13" fontWeight="600">ML Pipeline</text>
        <text x="510" y="288" textAnchor="middle" fill="var(--text-tertiary)" fontSize="10" fontFamily="monospace">GP / MLP / RF / FNO / PINN</text>

        {/* Arrow to Analytics */}
        <line x1="600" y1="275" x2="650" y2="275" stroke="var(--border-strong)" strokeWidth="1.5" markerEnd="url(#arrowhead)" />

        {/* Analytics */}
        <rect x="650" y="240" width="180" height="70" rx="8" fill="var(--bg-elevated)" stroke="var(--accent-warm)" strokeWidth="1.5" />
        <text x="740" y="268" textAnchor="middle" fill="var(--text-primary)" fontSize="13" fontWeight="600">Analytics</text>
        <text x="740" y="288" textAnchor="middle" fill="var(--text-tertiary)" fontSize="10" fontFamily="monospace">Sobol + Optuna + SHAP</text>

        {/* PostgreSQL */}
        <rect x="230" y="240" width="140" height="70" rx="8" fill="var(--bg-elevated)" stroke="var(--text-tertiary)" strokeWidth="1.5" />
        <text x="300" y="268" textAnchor="middle" fill="var(--text-primary)" fontSize="13" fontWeight="600">PostgreSQL</text>
        <text x="300" y="288" textAnchor="middle" fill="var(--text-tertiary)" fontSize="10" fontFamily="monospace">Event Store + CQRS</text>
        <line x1="390" y1="200" x2="330" y2="240" stroke="var(--border-strong)" strokeWidth="1" strokeDasharray="4 4" />

        {/* Arrowhead defs */}
        <defs>
          <marker id="arrowhead" markerWidth="8" markerHeight="6" refX="8" refY="3" orient="auto">
            <path d="M0,0 L8,3 L0,6" fill="var(--border-strong)" />
          </marker>
          <marker id="arrowhead-warn" markerWidth="8" markerHeight="6" refX="8" refY="3" orient="auto">
            <path d="M0,0 L8,3 L0,6" fill="var(--status-warning)" />
          </marker>
        </defs>
      </svg>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   Main Page
   ═══════════════════════════════════════════════════════════════════════════ */

export default function GuidePage() {
  const [expandedStep, setExpandedStep] = useState<string | null>(null);
  const [archExpanded, setArchExpanded] = useState(false);
  const [poroExpanded, setPoroExpanded] = useState(false);
  const [glossaryTerm, setGlossaryTerm] = useState<string | null>(null);

  // Esta rota traz o próprio 3D — o reservatório de Volve —, então o palco
  // global fica ocioso e transparente por baixo.
  //
  // `overture: "opening"` é o que esconde espinha, telemetria e trilho de tempo
  // (ver `ChromeVeil` em `control-room.tsx`). Ele vale ao ENTRAR na rota; a
  // rolagem do contêiner abaixo troca para `"platform"` ao passar do limiar, e
  // é assim que "entra de fato na plataforma".
  useStageIntent({
    specimen: "none",
    hud: "none",
    surface: "transparent",
    overture: "opening",
  });

  // O contêiner de rolagem desta rota é quem rola de verdade: a raiz da sala de
  // controle é `h-screen overflow-hidden`, então a janela não rola e ouvir
  // `window` não receberia evento nenhum. O herói precisa deste elemento para
  // medir o progresso da transição.
  const scrollRef = useRef<HTMLDivElement>(null);

  // O traço do logo se desenha ao carregar — animação que existia antes desta
  // rota virar herói e que eu tinha perdido ao mover o conteúdo para baixo da
  // dobra. Restaurada, agora respeitando `prefers-reduced-motion` (Restrição
  // 10): com movimento reduzido o hexágono já entra desenhado.
  const reducedMotion = usePrefersReducedMotion();

  return (
    <div ref={scrollRef} className="h-full overflow-y-auto bg-base">
      {/* ═══ ABERTURA — o reservatório de Volve ocupa a tela ═══ */}
      <section className="relative h-full min-h-[560px] w-full">
        <ReservoirHero scrollRef={scrollRef} />
      </section>

      <div className="mx-auto w-full max-w-[1200px] px-10 py-8">
        {/* ═══ GUIA — abaixo da dobra ═══ */}
        <section
          className="grid animate-[slide-up_500ms_ease_both] grid-cols-1 items-center gap-10 pb-2 pt-12 md:grid-cols-[minmax(0,1.15fr)_minmax(280px,0.85fr)]"
        >
          <div>
            {/* Logo */}
            <svg
              width="40"
              height="40"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="mb-4 block"
            >
              <path
                d="M12 2L21.5 7.5V16.5L12 22L2.5 16.5V7.5L12 2Z"
                stroke="var(--accent-primary)"
                strokeWidth="1.5"
                strokeLinejoin="round"
                {...(reducedMotion
                  ? {}
                  : { pathLength: 100, strokeDasharray: "100" })}
              >
                {reducedMotion ? null : (
                  <animate
                    attributeName="stroke-dashoffset"
                    from="100"
                    to="0"
                    dur="600ms"
                    fill="freeze"
                  />
                )}
              </path>
              <path
                d="M12 2V22M2.5 7.5L21.5 16.5M21.5 7.5L2.5 16.5"
                stroke="var(--accent-primary)"
                strokeWidth="1"
                strokeLinejoin="round"
                opacity="0.4"
              />
              <circle cx="12" cy="12" r="2" fill="var(--accent-primary)" />
            </svg>

            <MicroLabel>Guia da plataforma</MicroLabel>

            <h2 className="mt-2 text-[length:var(--text-3xl)] font-bold leading-tight tracking-tight text-primary">
              Poroelasticidade 3D
            </h2>
            <p className="mt-3 max-w-[560px] text-[length:var(--text-lg)] leading-relaxed text-secondary">
              Plataforma de simulação poroelástica para reservatórios de petróleo e gás.
              Resolve as equações acopladas de Biot em 3D com elementos finitos, modelos
              surrogate de ML, análise de sensibilidade e otimização bayesiana.
            </p>

            {/* O reset de globals.css voltou para dentro de `@layer base`, então
                as utilidades de espaçamento do Tailwind voltaram a valer e este
                bloco não precisa mais de margem inline. */}
            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                href="/solver"
                data-liquid=""
                className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-accent px-5 text-[length:var(--text-md)] font-medium text-[color:var(--bg-base)] transition-colors hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent-hover)]"
              >
                <Play size={16} />
                Iniciar Simulação
              </Link>
              <Link
                href="/dashboard"
                data-liquid=""
                className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-default px-5 text-[length:var(--text-md)] font-medium text-secondary transition-colors hover:border-strong hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent-hover)]"
              >
                <Database size={16} />
                Ver Dashboard
              </Link>
            </div>
          </div>

          <SpecReadout />
        </section>

        {/* ═══ O QUE E POROELASTICIDADE? ═══ */}
        <section className="mt-4 animate-[slide-up_500ms_ease_80ms_both]">
          <Drilldown
            expanded={poroExpanded}
            onToggle={() => setPoroExpanded(!poroExpanded)}
            accentColor="var(--accent-primary)"
            detail={
              <>
                <DrilldownSection title="O Fenômeno" accentColor="var(--accent-primary)">
                  <p className="text-[length:var(--text-base)] leading-relaxed text-secondary">
                    Imagine uma esponja sendo comprimida debaixo d&apos;água. A água é forçada para fora enquanto a esponja deforma. Em reservatórios de petróleo, isso acontece com rochas porosas a quilômetros de profundidade — quando extraímos fluido ou injetamos água, a rocha deforma e isso pode causar subsidência na superfície, afetar a integridade de poços e mudar a produtividade.
                  </p>
                </DrilldownSection>
                <DrilldownSection title="As Equações de Biot" accentColor="var(--status-running)">
                  <p className="text-[length:var(--text-base)] leading-relaxed text-secondary">
                    Maurice Biot (1941) formulou as equações que acoplam dois fenômenos: a deformação mecânica do esqueleto rochoso (governada por elasticidade) e o fluxo de fluido nos poros (governado pela lei de Darcy). Essas equações são resolvidas simultaneamente — a pressão do fluido afeta a deformação, e a deformação afeta o fluxo.
                  </p>
                </DrilldownSection>
                <DrilldownSection title="Por que Simular?" accentColor="var(--status-success)">
                  <p className="text-[length:var(--text-base)] leading-relaxed text-secondary">
                    Engenheiros de reservatório precisam prever: quanto o terreno vai afundar? O poço vai se deformar? A produção vai cair? Simular em 3D com condições reais (heterogeneidade, múltiplas camadas, diferentes fluidos) exige resolução numérica — é isso que esta plataforma faz.
                  </p>
                </DrilldownSection>
              </>
            }
          >
            <div className="flex items-center gap-3.5 rounded-lg border border-subtle bg-surface px-6 py-5 transition-colors hover:border-default">
              <BookOpen size={20} className="shrink-0 text-accent" />
              <div className="flex-1">
                <div className="text-[length:var(--text-lg)] font-semibold text-primary">
                  O que é Poroelasticidade?
                </div>
                <div className="mt-0.5 text-[length:var(--text-base)] text-tertiary">
                  Entenda o fenômeno físico que esta plataforma simula
                </div>
              </div>
              {poroExpanded
                ? <ChevronUp size={18} className="shrink-0 text-tertiary" />
                : <ChevronDown size={18} className="shrink-0 text-tertiary" />
              }
            </div>
          </Drilldown>
        </section>

        {/* ═══ SECTION 2: USER FLOW ═══ */}
        <section className="mt-4 animate-[slide-up_500ms_ease_100ms_both] py-8">
          <h2 className="text-[length:var(--text-xl)] font-semibold text-primary">Como Usar</h2>
          <p className="mt-1 text-[length:var(--text-base)] text-tertiary">
            Clique em cada passo para ver detalhes e acessar a página correspondente.
          </p>

          {/* Flow steps over a continuous pipeline */}
          <div className="mt-8 overflow-x-auto pb-4">
            <div className="relative flex items-start justify-center gap-3">
              <svg
                aria-hidden="true"
                viewBox="0 0 1000 72"
                preserveAspectRatio="none"
                className="pointer-events-none absolute left-0 top-0 h-[72px] w-full"
              >
                <path
                  d="M 36 36 H 964"
                  stroke="var(--border-strong)"
                  strokeWidth="1.5"
                  fill="none"
                />
                <circle r="3" fill="var(--accent-primary)">
                  <animateMotion
                    dur="6s"
                    repeatCount="indefinite"
                    path="M 36 36 H 964"
                  />
                </circle>
              </svg>

              {FLOW_STEPS.map((step, i) => (
                <FlowCard
                  key={step.id}
                  step={step}
                  index={i}
                  expanded={expandedStep === step.id}
                  onToggle={() => setExpandedStep(expandedStep === step.id ? null : step.id)}
                />
              ))}
            </div>
          </div>
        </section>

        {/* ═══ SECTION 3: ARCHITECTURE (collapsible) ═══ */}
        <section className="mt-6 animate-[slide-up_500ms_ease_200ms_both]">
          <button
            type="button"
            onClick={() => setArchExpanded(!archExpanded)}
            aria-expanded={archExpanded}
            data-liquid=""
            className={cn(
              "flex w-full cursor-pointer items-center justify-between border border-subtle bg-surface px-5 py-4 text-primary",
              "hover:border-default focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--accent-hover)]",
              archExpanded ? "rounded-t-lg" : "rounded-lg",
            )}
          >
            <div className="flex items-center gap-2.5">
              <Zap size={16} className="text-accent" />
              <span className="text-[length:var(--text-lg)] font-semibold">Arquitetura Técnica</span>
              <span className="rounded-sm bg-accent-subtle px-2 py-0.5 font-mono text-[length:var(--text-2xs)] font-semibold text-accent">
                20+ containers
              </span>
            </div>
            {archExpanded
              ? <ChevronUp size={18} className="text-tertiary" />
              : <ChevronDown size={18} className="text-tertiary" />}
          </button>

          {archExpanded && (
            <div className="animate-[scale-in_200ms_ease_both] rounded-b-lg border border-t-0 border-subtle bg-surface p-6">
              <ArchitectureDiagram />

              {/* Stack summary */}
              <div className="mt-6 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {[
                  { label: "Backend", value: "Python 3.12 + FastAPI", color: "var(--status-success)" },
                  { label: "Frontend", value: "Next.js 15 + React 19", color: "var(--accent-primary)" },
                  { label: "Solver", value: "FEniCSx / DOLFINx", color: "var(--status-running)" },
                  { label: "ML", value: "PyTorch + scikit-learn", color: "var(--status-warning)" },
                  { label: "Infra", value: "Docker + Kubernetes", color: "var(--text-tertiary)" },
                  { label: "Observabilidade", value: "Grafana LGTM + OTel", color: "var(--accent-warm)" },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-md border border-subtle bg-elevated px-3.5 py-2.5"
                    style={accentVars(item.color, 10)}
                  >
                    <MicroLabel className="font-semibold text-[color:var(--card-accent)]">
                      {item.label}
                    </MicroLabel>
                    <div className="mt-1 text-[length:var(--text-base)] font-medium text-primary">
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* ═══ GLOSSARIO RAPIDO ═══ */}
        <section className="mt-8 animate-[slide-up_500ms_ease_250ms_both]">
          <div className="mb-1 flex items-center gap-2.5">
            <HelpCircle size={18} className="text-tertiary" />
            <h2 className="text-[length:var(--text-xl)] font-semibold text-primary">Glossário Rápido</h2>
          </div>
          <p className="mb-4 mt-1 text-[length:var(--text-base)] text-tertiary">
            Termos-chave usados ao longo da plataforma. Clique para expandir.
          </p>

          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {([
              { id: "k", term: "Permeabilidade (k)", definition: "Quanto o fluido consegue fluir pela rocha. Arenito: alta. Folhelho: baixíssima.", color: "var(--status-running)" },
              { id: "E", term: "Módulo de Young (E)", definition: "Rigidez da rocha. Quanto maior, menos ela deforma sob carga.", color: "var(--status-success)" },
              { id: "nu", term: "Coeficiente de Poisson (nu)", definition: "Quanto a rocha expande lateralmente quando comprimida verticalmente. Varia de 0 a 0.5.", color: "var(--accent-primary)" },
              { id: "alpha", term: "Coeficiente de Biot (alpha)", definition: "Quanto a pressão de poro contribui para a tensão total. 1.0 = contribuição máxima.", color: "var(--status-warning)" },
              { id: "phi", term: "Porosidade (phi)", definition: "Fração do volume da rocha ocupada por poros. Arenito típico: 20%.", color: "var(--accent-warm)" },
              { id: "consolidação", term: "Consolidação", definition: "Processo pelo qual a pressão de poro dissipa ao longo do tempo e a carga é transferida para o esqueleto sólido.", color: "var(--status-warning)" },
              { id: "vonmises", term: "Von Mises", definition: "Medida de tensão equivalente usada para avaliar se a rocha pode falhar.", color: "var(--status-error)" },
            ]).map((item) => (
              <Drilldown
                key={item.id}
                expanded={glossaryTerm === item.id}
                onToggle={() => setGlossaryTerm(glossaryTerm === item.id ? null : item.id)}
                accentColor={item.color}
                detail={
                  <div className="py-1 text-[length:var(--text-base)] leading-relaxed text-secondary">
                    {item.definition}
                  </div>
                }
              >
                <div
                  className={cn(
                    "flex min-h-9 items-center justify-between rounded-md border bg-surface px-4 py-3 transition-colors",
                    glossaryTerm === item.id
                      ? "border-[color:var(--card-accent-soft)]"
                      : "border-subtle hover:border-default",
                  )}
                  style={accentVars(item.color, 27)}
                >
                  <span
                    className={cn(
                      "font-mono text-[length:var(--text-base)] font-semibold",
                      glossaryTerm === item.id
                        ? "text-[color:var(--card-accent)]"
                        : "text-primary",
                    )}
                  >
                    {item.term}
                  </span>
                  <ChevronDown
                    size={14}
                    className={cn(
                      "text-tertiary transition-transform duration-200",
                      glossaryTerm === item.id && "rotate-180",
                    )}
                  />
                </div>
              </Drilldown>
            ))}
          </div>
        </section>

        {/* ═══ SECTION 4: PLATFORM MODULES ═══ */}
        <section className="mt-8 animate-[slide-up_500ms_ease_300ms_both] pb-12">
          <h2 className="text-[length:var(--text-xl)] font-semibold text-primary">Módulos da Plataforma</h2>
          <p className="mb-5 mt-1 text-[length:var(--text-base)] text-tertiary">
            Cada módulo pode ser acessado pelo menu lateral.
          </p>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {PLATFORM_MODULES.map((mod, i) => {
              const Icon = mod.icon;
              return (
                <Link
                  key={mod.title}
                  href={mod.href}
                  data-liquid=""
                  className="block animate-[slide-up_400ms_ease_both] rounded-lg border border-subtle bg-surface p-5 no-underline hover:border-default hover:shadow-[var(--shadow-md)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--card-accent)]"
                  style={{
                    ...accentVars(mod.tagColor, 10),
                    animationDelay: `${300 + i * 60}ms`,
                  }}
                >
                  <div className="mb-2.5 flex items-center gap-2.5">
                    <Icon size={18} className="text-[color:var(--card-accent)]" />
                    <span className="text-[length:var(--text-lg)] font-semibold text-primary">{mod.title}</span>
                    <span className="ml-auto rounded-sm bg-[var(--card-accent-soft)] px-1.5 py-0.5 font-mono text-[length:var(--text-2xs)] font-semibold text-[color:var(--card-accent)]">
                      {mod.tag}
                    </span>
                  </div>
                  <p className="text-[length:var(--text-base)] leading-normal text-secondary">
                    {mod.description}
                  </p>
                </Link>
              );
            })}
          </div>
        </section>

        {/* ═══ RODAPÉ ═══ */}
        <footer className="pb-10 text-center">
          <MicroLabel className="font-semibold">
            MBA ENG. SOFTWARE · MBA DATA SCIENCE
          </MicroLabel>
        </footer>
      </div>
    </div>
  );
}
