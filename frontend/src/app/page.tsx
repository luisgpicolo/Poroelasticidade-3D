"use client";

import Link from "next/link";
import { useState } from "react";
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
    subtitle: "Parametros",
    description: "Imagine que voce vai construir um modelo de um reservatorio de petroleo. Aqui voce define o 'cenario': qual o tamanho do bloco de rocha, que tipo de rocha e (arenito, calcario, folhelho), qual fluido esta nos poros (agua, oleo), e quanta pressao esta sendo aplicada. E como montar o tabuleiro antes de jogar.",
    href: "/solver",
    color: "var(--accent-primary)",
  },
  {
    id: "simulate",
    icon: Play,
    title: "Simular",
    subtitle: "FEM Solver",
    description: "O solver resolve as equacoes de Biot — que descrevem como a rocha deforma e o fluido escoa ao mesmo tempo. Imagine apertar uma esponja molhada: a agua sai enquanto a esponja comprime. O FEniCSx faz esse calculo em 3D dividindo o bloco em milhares de pequenos pedacos (elementos finitos). Se o FEniCSx nao estiver disponivel, usamos a solucao analitica de Terzaghi (1D, mais simples mas exata).",
    href: "/solver",
    color: "var(--status-success)",
  },
  {
    id: "visualize",
    icon: Box,
    title: "Visualizar 3D",
    subtitle: "Three.js",
    description: "Apos a simulacao, voce pode explorar os resultados em 3D: campos de cores mostram onde a pressao e maior (vermelho), onde o deslocamento e mais intenso, e onde as tensoes estao criticas. Use o mouse para rotacionar, zoom e pan. A timeline permite ver a evolucao ao longo do tempo — como a pressao dissipa e a rocha consolida.",
    href: "/simulations",
    color: "var(--status-running)",
  },
  {
    id: "surrogate",
    icon: BrainCircuit,
    title: "Surrogate",
    subtitle: "ML Models",
    description: "Cada simulacao FEM pode levar minutos ou horas. Modelos surrogate sao 'atalhos inteligentes' — treinamos redes neurais e modelos estatisticos nos resultados do FEM, e eles conseguem prever o resultado de NOVAS configuracoes em milissegundos (10.000x mais rapido). E como ter um 'oraculo' que aprendeu o padrao.",
    href: "/surrogate",
    color: "var(--status-warning)",
  },
  {
    id: "sensitivity",
    icon: BarChart3,
    title: "Sensibilidade",
    subtitle: "Sobol",
    description: "Nem todos os parametros importam igualmente. A analise de sensibilidade responde: 'se eu mudar a permeabilidade em 10%, quanto o resultado muda?' Usamos indices Sobol que decompoe a variancia total em contribuicoes de cada parametro. Resultado: voce sabe exatamente onde focar seus esforcos.",
    href: "/sensitivity",
    color: "#f472b6",
  },
  {
    id: "optimize",
    icon: Target,
    title: "Otimizar",
    subtitle: "Bayesiana",
    description: "Dado que voce quer minimizar o deslocamento e o tempo de consolidacao, quais valores de E, k, nu, alpha e phi usar? A otimizacao bayesiana explora o espaco de parametros de forma inteligente (nao aleatoria), encontrando as melhores configuracoes com o menor numero de simulacoes possivel.",
    href: "/optimization",
    color: "#fb923c",
  },
];

const PLATFORM_MODULES: PlatformModule[] = [
  {
    icon: Layers,
    title: "Solver FEM",
    description: "FEniCSx/DOLFINx resolve as equacoes acopladas de Biot em 3D. Suporta 4 tipos de elementos (Tet4, Tet10, Hex8, Hex27) com fallback analitico Terzaghi.",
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
    description: "Indices Sobol (S1 e ST) com decomposicao de variancia via SALib. Identifica quais parametros mais impactam o resultado.",
    href: "/sensitivity",
    tag: "Sobol",
    tagColor: "#f472b6",
  },
  {
    icon: Target,
    title: "Otimizacao Bayesiana",
    description: "Optuna com TPE e NSGA-II para otimizacao single e multi-objetivo. Visualizacao de frentes de Pareto e importancia de parametros.",
    href: "/optimization",
    tag: "Optuna",
    tagColor: "#fb923c",
  },
  {
    icon: LineChart,
    title: "Series Temporais",
    description: "Previsao de consolidacao com LSTM e SARIMAX. Graficos de forecast com intervalos de confianca.",
    href: "/timeseries",
    tag: "LSTM",
    tagColor: "var(--accent-primary)",
  },
  {
    icon: Eye,
    title: "Visualizacao 3D",
    description: "Viewer interativo com Three.js / React Three Fiber. Campos de cores, timeline scrubber, probe lines e animacao temporal.",
    href: "/simulations",
    tag: "Three.js",
    tagColor: "var(--status-running)",
  },
];

/* ═══════════════════════════════════════════════════════════════════════════
   Sub-components
   ═══════════════════════════════════════════════════════════════════════════ */

function FlowCard({ step, index, expanded, onToggle }: {
  step: FlowStep;
  index: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const Icon = step.icon;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 0,
        animation: `slide-up 400ms ease ${index * 80}ms both`,
        flex: 1,
        minWidth: 140,
      }}
    >
      {/* Node */}
      <button
        onClick={onToggle}
        style={{
          width: 72,
          height: 72,
          borderRadius: "var(--radius-xl)",
          backgroundColor: "var(--bg-surface)",
          border: expanded ? `2px solid ${step.color}` : "1px solid var(--border-default)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
          transition: "all var(--transition-base)",
          boxShadow: expanded ? `0 0 20px ${step.color}22` : "none",
        }}
      >
        <Icon size={28} style={{ color: step.color }} />
      </button>

      {/* Step number */}
      <div
        style={{
          marginTop: 10,
          fontSize: 10,
          fontFamily: "var(--font-mono)",
          color: "var(--text-tertiary)",
          fontWeight: 600,
          letterSpacing: "0.05em",
        }}
      >
        PASSO {index + 1}
      </div>

      {/* Title */}
      <div
        style={{
          fontSize: 14,
          fontWeight: 600,
          color: "var(--text-primary)",
          marginTop: 2,
          textAlign: "center",
        }}
      >
        {step.title}
      </div>

      {/* Subtitle */}
      <div
        style={{
          fontSize: 11,
          color: step.color,
          fontFamily: "var(--font-mono)",
          marginTop: 2,
        }}
      >
        {step.subtitle}
      </div>

      {/* Expandable description */}
      {expanded && (
        <div
          style={{
            marginTop: 12,
            padding: "12px 16px",
            backgroundColor: "var(--bg-elevated)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "var(--radius-lg)",
            maxWidth: 220,
            animation: "scale-in 200ms ease both",
          }}
        >
          <p
            style={{
              fontSize: 12,
              color: "var(--text-secondary)",
              lineHeight: 1.5,
              margin: 0,
            }}
          >
            {step.description}
          </p>
          <Link
            href={step.href}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              marginTop: 10,
              fontSize: 12,
              fontWeight: 500,
              color: step.color,
              textDecoration: "none",
            }}
          >
            Abrir <ArrowRight size={12} />
          </Link>
        </div>
      )}
    </div>
  );
}

function FlowArrow({ index }: { index: number }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        paddingBottom: 60,
        animation: `fade-in 400ms ease ${index * 80 + 40}ms both`,
      }}
    >
      <svg width="32" height="20" viewBox="0 0 32 20" fill="none">
        <path
          d="M0 10H24M24 10L18 4M24 10L18 16"
          stroke="var(--border-strong)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <animate
            attributeName="stroke"
            values="var(--border-strong);var(--accent-primary);var(--border-strong)"
            dur="3s"
            repeatCount="indefinite"
            begin={`${index * 0.5}s`}
          />
        </path>
      </svg>
    </div>
  );
}

function ArchitectureDiagram() {
  return (
    <div style={{ overflowX: "auto", padding: "8px 0" }}>
      <svg
        viewBox="0 0 900 340"
        fill="none"
        style={{ width: "100%", maxWidth: 900, margin: "0 auto", display: "block" }}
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
        <rect x="650" y="240" width="180" height="70" rx="8" fill="var(--bg-elevated)" stroke="#f472b6" strokeWidth="1.5" />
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

  return (
    <div
      className="h-full overflow-y-auto"
      style={{ backgroundColor: "var(--bg-base)" }}
    >
      <div
        className="w-full px-10 py-8"
        style={{ maxWidth: "1200px", margin: "0 auto" }}
      >
        {/* ═══ HERO ═══ */}
        <section
          style={{
            textAlign: "center",
            padding: "40px 0 48px",
            animation: "slide-up 500ms ease both",
          }}
        >
          {/* Logo */}
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 20 }}>
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 2L21.5 7.5V16.5L12 22L2.5 16.5V7.5L12 2Z"
                stroke="var(--accent-primary)"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <path
                d="M12 2V22M2.5 7.5L21.5 16.5M21.5 7.5L2.5 16.5"
                stroke="var(--accent-primary)"
                strokeWidth="1"
                strokeLinejoin="round"
                opacity="0.4"
              />
              <circle cx="12" cy="12" r="2" fill="var(--accent-primary)" />
            </svg>
          </div>

          <h1
            style={{
              fontSize: 32,
              fontWeight: 700,
              color: "var(--text-primary)",
              letterSpacing: "-0.02em",
              lineHeight: 1.2,
              margin: 0,
            }}
          >
            Poroelasticidade 3D
          </h1>
          <p
            style={{
              fontSize: 15,
              color: "var(--text-secondary)",
              marginTop: 12,
              lineHeight: 1.6,
              maxWidth: 600,
              marginLeft: "auto",
              marginRight: "auto",
            }}
          >
            Plataforma de simulacao poroelastica para reservatorios de petroleo e gas.
            Resolve as equacoes acopladas de Biot em 3D com elementos finitos, modelos
            surrogate de ML, analise de sensibilidade e otimizacao bayesiana.
          </p>

          <div style={{ display: "flex", gap: 12, justifyContent: "center", marginTop: 24 }}>
            <Link
              href="/solver"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 20px",
                borderRadius: "var(--radius-md)",
                backgroundColor: "var(--accent-primary)",
                color: "#fff",
                fontSize: 14,
                fontWeight: 500,
                textDecoration: "none",
                transition: "background-color var(--transition-base)",
              }}
              onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "var(--accent-hover)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "var(--accent-primary)"; }}
            >
              <Play size={16} />
              Iniciar Simulacao
            </Link>
            <Link
              href="/dashboard"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 20px",
                borderRadius: "var(--radius-md)",
                backgroundColor: "transparent",
                border: "1px solid var(--border-default)",
                color: "var(--text-secondary)",
                fontSize: 14,
                fontWeight: 500,
                textDecoration: "none",
                transition: "all var(--transition-base)",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = "var(--border-strong)";
                e.currentTarget.style.color = "var(--text-primary)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = "var(--border-default)";
                e.currentTarget.style.color = "var(--text-secondary)";
              }}
            >
              <Database size={16} />
              Ver Dashboard
            </Link>
          </div>

          {/* MBA badges */}
          <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 20 }}>
            <span style={{
              fontSize: 10, fontWeight: 600, fontFamily: "var(--font-mono)",
              padding: "3px 10px", borderRadius: 4,
              backgroundColor: "var(--accent-subtle)", color: "var(--accent-primary)",
              letterSpacing: "0.04em",
            }}>
              MBA ENG. SOFTWARE
            </span>
            <span style={{
              fontSize: 10, fontWeight: 600, fontFamily: "var(--font-mono)",
              padding: "3px 10px", borderRadius: 4,
              backgroundColor: "rgba(251, 191, 36, 0.1)", color: "var(--status-warning)",
              letterSpacing: "0.04em",
            }}>
              MBA DATA SCIENCE
            </span>
          </div>
        </section>

        {/* ═══ O QUE E POROELASTICIDADE? ═══ */}
        <section
          style={{
            marginTop: 16,
            animation: "slide-up 500ms ease 80ms both",
          }}
        >
          <Drilldown
            expanded={poroExpanded}
            onToggle={() => setPoroExpanded(!poroExpanded)}
            accentColor="var(--accent-primary)"
            detail={
              <>
                <DrilldownSection title="O Fenomeno" accentColor="var(--accent-primary)">
                  <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.7, margin: 0 }}>
                    Imagine uma esponja sendo comprimida debaixo d&apos;agua. A agua e forcada para fora enquanto a esponja deforma. Em reservatorios de petroleo, isso acontece com rochas porosas a quilometros de profundidade — quando extraimos fluido ou injetamos agua, a rocha deforma e isso pode causar subsidencia na superficie, afetar a integridade de pocos e mudar a produtividade.
                  </p>
                </DrilldownSection>
                <DrilldownSection title="As Equacoes de Biot" accentColor="var(--status-running)">
                  <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.7, margin: 0 }}>
                    Maurice Biot (1941) formulou as equacoes que acoplam dois fenomenos: a deformacao mecanica do esqueleto rochoso (governada por elasticidade) e o fluxo de fluido nos poros (governado pela lei de Darcy). Essas equacoes sao resolvidas simultaneamente — a pressao do fluido afeta a deformacao, e a deformacao afeta o fluxo.
                  </p>
                </DrilldownSection>
                <DrilldownSection title="Por que Simular?" accentColor="var(--status-success)">
                  <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.7, margin: 0 }}>
                    Engenheiros de reservatorio precisam prever: quanto o terreno vai afundar? O poco vai se deformar? A producao vai cair? Simular em 3D com condicoes reais (heterogeneidade, multiplas camadas, diferentes fluidos) exige resolucao numerica — e isso que esta plataforma faz.
                  </p>
                </DrilldownSection>
              </>
            }
          >
            <div
              style={{
                padding: "20px 24px",
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "var(--radius-lg)",
                display: "flex",
                alignItems: "center",
                gap: 14,
                transition: "all var(--transition-base)",
              }}
              onMouseEnter={(e) => { e.currentTarget.style.borderColor = "var(--border-default)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border-subtle)"; }}
            >
              <BookOpen size={20} style={{ color: "var(--accent-primary)", flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
                  O que e Poroelasticidade?
                </div>
                <div style={{ fontSize: 13, color: "var(--text-tertiary)", marginTop: 2 }}>
                  Entenda o fenomeno fisico que esta plataforma simula
                </div>
              </div>
              {poroExpanded
                ? <ChevronUp size={18} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
                : <ChevronDown size={18} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
              }
            </div>
          </Drilldown>
        </section>

        {/* ═══ SECTION 2: USER FLOW ═══ */}
        <section
          style={{
            marginTop: 16,
            padding: "32px 0",
            animation: "slide-up 500ms ease 100ms both",
          }}
        >
          <h2 style={{ fontSize: 18, fontWeight: 600, color: "var(--text-primary)", margin: 0 }}>
            Como Usar
          </h2>
          <p style={{ fontSize: 13, color: "var(--text-tertiary)", marginTop: 4 }}>
            Clique em cada passo para ver detalhes e acessar a pagina correspondente.
          </p>

          {/* Flow steps with arrows */}
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "center",
              gap: 0,
              marginTop: 32,
              overflowX: "auto",
              paddingBottom: 16,
            }}
          >
            {FLOW_STEPS.map((step, i) => (
              <div key={step.id} style={{ display: "flex", alignItems: "flex-start" }}>
                <FlowCard
                  step={step}
                  index={i}
                  expanded={expandedStep === step.id}
                  onToggle={() => setExpandedStep(expandedStep === step.id ? null : step.id)}
                />
                {i < FLOW_STEPS.length - 1 && <FlowArrow index={i} />}
              </div>
            ))}
          </div>
        </section>

        {/* ═══ SECTION 3: ARCHITECTURE (collapsible) ═══ */}
        <section
          style={{
            marginTop: 24,
            animation: "slide-up 500ms ease 200ms both",
          }}
        >
          <button
            onClick={() => setArchExpanded(!archExpanded)}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "16px 20px",
              backgroundColor: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
              borderRadius: archExpanded ? "var(--radius-lg) var(--radius-lg) 0 0" : "var(--radius-lg)",
              cursor: "pointer",
              transition: "all var(--transition-base)",
              color: "var(--text-primary)",
            }}
            onMouseEnter={(e) => { e.currentTarget.style.borderColor = "var(--border-default)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border-subtle)"; }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Zap size={16} style={{ color: "var(--accent-primary)" }} />
              <span style={{ fontSize: 15, fontWeight: 600 }}>Arquitetura Tecnica</span>
              <span style={{
                fontSize: 10, fontWeight: 600, fontFamily: "var(--font-mono)",
                padding: "2px 8px", borderRadius: 4,
                backgroundColor: "var(--accent-subtle)", color: "var(--accent-primary)",
              }}>
                20+ containers
              </span>
            </div>
            {archExpanded ? <ChevronUp size={18} style={{ color: "var(--text-tertiary)" }} /> : <ChevronDown size={18} style={{ color: "var(--text-tertiary)" }} />}
          </button>

          {archExpanded && (
            <div
              style={{
                padding: "24px",
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
                borderTop: "none",
                borderRadius: "0 0 var(--radius-lg) var(--radius-lg)",
                animation: "scale-in 200ms ease both",
              }}
            >
              <ArchitectureDiagram />

              {/* Stack summary */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, 1fr)",
                  gap: 12,
                  marginTop: 24,
                }}
              >
                {[
                  { label: "Backend", value: "Python 3.12 + FastAPI", color: "var(--status-success)" },
                  { label: "Frontend", value: "Next.js 15 + React 19", color: "var(--accent-primary)" },
                  { label: "Solver", value: "FEniCSx / DOLFINx", color: "var(--status-running)" },
                  { label: "ML", value: "PyTorch + scikit-learn", color: "var(--status-warning)" },
                  { label: "Infra", value: "Docker + Kubernetes", color: "var(--text-tertiary)" },
                  { label: "Observabilidade", value: "Grafana LGTM + OTel", color: "#f472b6" },
                ].map((item) => (
                  <div
                    key={item.label}
                    style={{
                      padding: "10px 14px",
                      backgroundColor: "var(--bg-elevated)",
                      border: "1px solid var(--border-subtle)",
                      borderRadius: "var(--radius-md)",
                    }}
                  >
                    <div style={{ fontSize: 10, color: item.color, fontWeight: 600, fontFamily: "var(--font-mono)", letterSpacing: "0.04em" }}>
                      {item.label.toUpperCase()}
                    </div>
                    <div style={{ fontSize: 13, color: "var(--text-primary)", marginTop: 4, fontWeight: 500 }}>
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* ═══ GLOSSARIO RAPIDO ═══ */}
        <section
          style={{
            marginTop: 32,
            animation: "slide-up 500ms ease 250ms both",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
            <HelpCircle size={18} style={{ color: "var(--text-tertiary)" }} />
            <h2 style={{ fontSize: 18, fontWeight: 600, color: "var(--text-primary)", margin: 0 }}>
              Glossario Rapido
            </h2>
          </div>
          <p style={{ fontSize: 13, color: "var(--text-tertiary)", marginTop: 4, marginBottom: 16 }}>
            Termos-chave usados ao longo da plataforma. Clique para expandir.
          </p>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, 1fr)",
              gap: 8,
            }}
          >
            {([
              { id: "k", term: "Permeabilidade (k)", definition: "Quanto o fluido consegue fluir pela rocha. Arenito: alta. Folhelho: baixissima.", color: "var(--status-running)" },
              { id: "E", term: "Modulo de Young (E)", definition: "Rigidez da rocha. Quanto maior, menos ela deforma sob carga.", color: "var(--status-success)" },
              { id: "nu", term: "Coeficiente de Poisson (nu)", definition: "Quanto a rocha expande lateralmente quando comprimida verticalmente. Varia de 0 a 0.5.", color: "var(--accent-primary)" },
              { id: "alpha", term: "Coeficiente de Biot (alpha)", definition: "Quanto a pressao de poro contribui para a tensao total. 1.0 = contribuicao maxima.", color: "var(--status-warning)" },
              { id: "phi", term: "Porosidade (phi)", definition: "Fracao do volume da rocha ocupada por poros. Arenito tipico: 20%.", color: "#f472b6" },
              { id: "consolidacao", term: "Consolidacao", definition: "Processo pelo qual a pressao de poro dissipa ao longo do tempo e a carga e transferida para o esqueleto solido.", color: "#fb923c" },
              { id: "vonmises", term: "Von Mises", definition: "Medida de tensao equivalente usada para avaliar se a rocha pode falhar.", color: "var(--status-error)" },
            ]).map((item) => (
              <Drilldown
                key={item.id}
                expanded={glossaryTerm === item.id}
                onToggle={() => setGlossaryTerm(glossaryTerm === item.id ? null : item.id)}
                accentColor={item.color}
                detail={
                  <div style={{
                    fontSize: 13,
                    color: "var(--text-secondary)",
                    lineHeight: 1.6,
                    padding: "4px 0",
                  }}>
                    {item.definition}
                  </div>
                }
              >
                <div
                  style={{
                    padding: "12px 16px",
                    backgroundColor: "var(--bg-surface)",
                    border: `1px solid ${glossaryTerm === item.id ? item.color + "44" : "var(--border-subtle)"}`,
                    borderRadius: "var(--radius-md)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    transition: "all var(--transition-base)",
                  }}
                >
                  <span style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: glossaryTerm === item.id ? item.color : "var(--text-primary)",
                    fontFamily: "var(--font-mono)",
                  }}>
                    {item.term}
                  </span>
                  <ChevronDown
                    size={14}
                    style={{
                      color: "var(--text-tertiary)",
                      transform: glossaryTerm === item.id ? "rotate(180deg)" : "rotate(0deg)",
                      transition: "transform 200ms ease",
                    }}
                  />
                </div>
              </Drilldown>
            ))}
          </div>
        </section>

        {/* ═══ SECTION 4: PLATFORM MODULES ═══ */}
        <section
          style={{
            marginTop: 32,
            paddingBottom: 48,
            animation: "slide-up 500ms ease 300ms both",
          }}
        >
          <h2 style={{ fontSize: 18, fontWeight: 600, color: "var(--text-primary)", margin: 0 }}>
            Modulos da Plataforma
          </h2>
          <p style={{ fontSize: 13, color: "var(--text-tertiary)", marginTop: 4, marginBottom: 20 }}>
            Cada modulo pode ser acessado pelo menu lateral.
          </p>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, 1fr)",
              gap: 12,
            }}
          >
            {PLATFORM_MODULES.map((mod, i) => {
              const Icon = mod.icon;
              return (
                <Link
                  key={mod.title}
                  href={mod.href}
                  style={{
                    display: "block",
                    padding: "20px",
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "var(--radius-lg)",
                    textDecoration: "none",
                    transition: "all var(--transition-base)",
                    animation: `slide-up 400ms ease ${300 + i * 60}ms both`,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderColor = "var(--border-default)";
                    e.currentTarget.style.transform = "translateY(-1px)";
                    e.currentTarget.style.boxShadow = "var(--shadow-md)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderColor = "var(--border-subtle)";
                    e.currentTarget.style.transform = "translateY(0)";
                    e.currentTarget.style.boxShadow = "none";
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                    <Icon size={18} style={{ color: mod.tagColor }} />
                    <span style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
                      {mod.title}
                    </span>
                    <span style={{
                      fontSize: 9, fontWeight: 600, fontFamily: "var(--font-mono)",
                      padding: "2px 6px", borderRadius: 3,
                      backgroundColor: `${mod.tagColor}18`, color: mod.tagColor,
                      letterSpacing: "0.03em", marginLeft: "auto",
                    }}>
                      {mod.tag}
                    </span>
                  </div>
                  <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5, margin: 0 }}>
                    {mod.description}
                  </p>
                </Link>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
