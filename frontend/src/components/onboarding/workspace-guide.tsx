"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { ArrowLeft, ArrowRight, CircleHelp, X } from "lucide-react";
import { resolveTourPosition, type TourPosition } from "@/lib/onboarding-tour";
import { hasResultTour } from "@/lib/tutorial-simulation";

export const WORKSPACE_GUIDE_REPLAY_EVENT = "poro3d:replay-workspace-guide";
const STORAGE_PREFIX = "poro3d_workspace_guide";

export type WorkspaceGuideStep = {
  target: string;
  title: string;
  copy: string;
};

// Keep the empty route definition referentially stable. The guide lives in
// the persistent shell; returning a new [] for Home/Solver would recreate its
// effects every render and repeatedly clear state while the dedicated tour is
// active.
const EMPTY_GUIDE_STEPS: readonly WorkspaceGuideStep[] = [];

const GUIDES: Record<string, readonly WorkspaceGuideStep[]> = {
  "/info": [
    { target: "info-overview", title: "Explore the project report", copy: "Info explains the science, software and data behind Poro3D. It describes the implemented methods and their assumptions; reading it does not start a calculation." },
    { target: "info-navigation", title: "Choose a chapter or search a topic", copy: "Use the reading map to jump to physics, architecture, Docker services or model analysis. Search narrows the report to the topic you need." },
    { target: "info-explorer", title: "Follow a calculation through the system", copy: "Switch between Hosted analytical and External FEM to see where each calculation runs, what it returns and which infrastructure it needs." },
    { target: "info-equations", title: "Connect each equation to its meaning", copy: "Expand the formula explanations to read the symbols, physical units and assumptions. The hosted Terzaghi calculation is a one-dimensional model displayed on a three-dimensional geometry." },
    { target: "info-references", title: "Read the original sources", copy: "References link to the underlying theory, numerical methods, architecture and open datasets. The report also gives source-file pointers for the implementation." },
  ],
  "/dashboard": [
    { target: "dashboard-overview", title: "Read the operational overview", copy: "Use these cards for the current count, completion state, and typical run duration. They summarize saved simulations; they do not run a new calculation." },
    { target: "dashboard-recent", title: "Open a saved result", copy: "Recent simulations are the fastest path back to a result. Select one to inspect its fields, mesh, time frames, and configuration." },
    { target: "dashboard-system", title: "Check connected services", copy: "This panel reports the services available to this installation. A missing external API limits FEM features, while the hosted analytical route remains available." },
  ],
  "/simulations": [
    { target: "simulations-list", title: "Browse saved simulations", copy: "Filter by run state, expand a row for its configuration, then open the full 3D result when it is ready." },
    { target: "simulations-new", title: "Create a simulation", copy: "Start here to choose a reservoir, set physical assumptions, and validate a case before calculation." },
  ],
  "/simulations/new": [
    { target: "new-simulation-redirect", title: "Use the unified simulation workspace", copy: "New simulations are configured in one workspace so geometry, limits, solver route, and results stay connected." },
  ],
  "/analytics": [
    { target: "analytics-overview", title: "Machine-learning models, not simulation history", copy: "This workspace evaluates available surrogate models and their metrics. Physical simulation runs remain under Simulations." },
    { target: "analytics-models", title: "Expand a model before using it", copy: "Select a model row to reveal its inputs, outputs, training context, and metrics. The row is interactive even though it is presented as a table." },
    { target: "analytics-performance", title: "Read R² as a dimensionless fit metric", copy: "R² compares surrogate predictions with its measured evaluation data. It has no physical unit and does not guarantee accuracy beyond the model’s documented range." },
    { target: "analytics-sensitivity", title: "Read the dataset-level Sobol indices", copy: "Expand this section to compare S1 and ST. These indices are dimensionless — S1 is direct influence, ST includes interactions — and they describe the shared training dataset, so they are the same for every surrogate listed above." },
    { target: "analytics-train", title: "Request training and read the returned status", copy: "Train New Model contacts the configured training workflow. The result appears here as a status message; an installation with pre-trained models explains that limitation instead of failing silently." },
  ],
  "/timeseries": [
    { target: "timeseries-overview", title: "Trace a completed simulation through time", copy: "This workspace derives probe histories from a completed simulation. It does not create a new physical run." },
    { target: "timeseries-select", title: "Choose the completed simulation", copy: "Selecting a completed case automatically runs the probe analysis for that case. Change it whenever you want to inspect another response." },
    { target: "timeseries-results", title: "Read time and field units directly", copy: "Charts use time [s], pore pressure p [Pa], vertical displacement uz [m], and ln(p / 1 Pa), which is dimensionless. Missing samples are unavailable, not zero." },
  ],
  "/sensitivity": [
    { target: "sensitivity-overview", title: "Analyze the 1-D Terzaghi response", copy: "Sensitivity estimates which input assumptions influence the selected Terzaghi response. It is not a spatial FEM-field sensitivity calculation." },
    { target: "sensitivity-help", title: "Open the method note before interpreting a chart", copy: "Open this disclosure for the scalar Sobol method, the selected case, and the response being measured. It is the source of truth for this page’s scope." },
    { target: "sensitivity-run", title: "Choose a case, then run the stated analysis", copy: "Select Reference Terzaghi or a completed simulation, review the scenario, and run analysis. The method varies independent material inputs within ±20% while H [m], p0 [Pa], and μ [Pa·s] stay explicit constants." },
    { target: "sensitivity-results", title: "Compare dimensionless influence measures", copy: "S1 is direct influence and ST includes interactions. The Sobol bars and output-influence axis are dimensionless; scatter axes are normalized for comparison." },
  ],
  "/experiments": [
    { target: "experiments-overview", title: "Review tracked MLflow experiments", copy: "This is a record of machine-learning experiments and their metrics, separate from reservoir simulation results." },
    { target: "experiments-list", title: "Select experiments from the table", copy: "Use the experiment table to inspect configuration and recorded outcome. Select at least two compatible entries to unlock comparison." },
    { target: "experiments-compare", title: "Compare selected experiments", copy: "This panel appears after two or more experiments are selected. Compare the same metric and response definition before drawing a conclusion." },
  ],
  "/optimization": [
    { target: "optimization-overview", title: "Search the analytical Terzaghi response", copy: "Optimization evaluates a deterministic 200-sample analytical search. It proposes candidates; it does not replace validation by a physical simulation." },
    { target: "optimization-run", title: "Run the displayed objective and bounds", copy: "Start only after reviewing the objective and parameter limits shown here. The calculation evaluates the stated analytical search, not an undisclosed optimizer." },
    { target: "optimization-results", title: "Read the Pareto trade-off with units", copy: "The Pareto axes show displacement [m] and consolidation time [s]. Parameter-importance Sobol values are dimensionless." },
  ],
  "/surrogate": [
    { target: "surrogate-overview", title: "Query an available surrogate workflow", copy: "A surrogate estimates a response faster than a full solver, but only within its stated data and input ranges." },
    { target: "surrogate-predictor", title: "Enter inputs within their controlled ranges", copy: "Each input shows the supported range and physical unit. Keep values inside those bounds before requesting a prediction." },
    { target: "surrogate-results", title: "Read prediction quality with the output unit", copy: "Actual-versus-predicted axes use the selected output’s unit: m, Pa, or s. Residual information reports sample count and model context, not a physical validation." },
  ],
  "/settings": [
    { target: "settings-connection", title: "Set the optional external API URL", copy: "API URL is the http(s) address of an external FEM service. It is used only when you choose External FEM API; it does not install, start, or expose a service by itself." },
    { target: "settings-connection", title: "Set WebSocket only when the API provides it", copy: "WebSocket URL is optional. Leave it blank to derive it from the API URL when supported; use only a ws:// or wss:// endpoint supplied by that service." },
    { target: "settings-solver", title: "Choose a default frame count", copy: "Default time steps prefill new simulations and must be a whole number from 1 to 500. A case may store fewer visual frames when its data budget requires it." },
    { target: "settings-solver", title: "Set a convergence tolerance", copy: "Tolerance is a numerical stopping criterion, constrained from 1e-12 to 1e-3. Smaller values can require more solver work; it is still validated for every new case." },
    { target: "settings-display", title: "Choose the opening result field", copy: "Default field chooses whether a new result opens on displacement, pore pressure, or von Mises stress. It changes the viewer selection, not the stored values." },
    { target: "settings-display", title: "Set display-only preferences", copy: "Colour-map and mesh-edge preferences affect how a result is drawn. They never change physical results, their units, or a saved simulation." },
    { target: "settings-save", title: "Resolve invalid values before saving", copy: "Every editable setting is checked for a supported type, range, and URL format. An invalid field shows its reason and cannot be silently persisted." },
    { target: "settings-save", title: "Save defaults for future work", copy: "Save Settings stores these validated preferences in this browser. Existing simulations keep their original configuration and results." },
  ],
};

const SIMULATION_GUIDE: readonly WorkspaceGuideStep[] = [
  { target: "simulation-view", title: "Inspect the three-dimensional result", copy: "Drag the model to orbit it. The lower-right orientation widget already identifies X, Y, and Z, so the model view remains uncluttered." },
  { target: "simulation-field", title: "Choose a physical field", copy: "Pressure, displacement, and von Mises stress use the colour scale and units shown beside the view." },
  { target: "simulation-fit", title: "Recover a useful framing", copy: "Fit model resets the orbit camera to the full mesh bounds after inspection. It changes only the camera, never the result." },
  { target: "simulation-mesh", title: "Show mesh edges when needed", copy: "Mesh edges reveals the displayed finite-element surface. Turn it off when it obscures the field pattern." },
  { target: "simulation-inspector", title: "Open detailed readings", copy: "Details and profiles opens the side panel for boundary conditions, profile probes, and result metadata." },
  { target: "simulation-profiles", title: "Read profiles beside the model", copy: "The Profiles tab samples the selected result along documented probe lines. Its axes and labels state the field and physical unit for the current frame." },
  { target: "simulation-timeline", title: "Move through calculated frames", copy: "Use the timeline to inspect the frames that were actually stored. Requested solver steps and available visual frames can differ." },
];

function normalizePathname(pathname: string): string {
  if (pathname.startsWith("/simulations/") && pathname !== "/simulations/new") return "/simulations/[id]";
  return pathname.replace(/\/+$/, "") || "/";
}

export function getWorkspaceGuideSteps(pathname: string): readonly WorkspaceGuideStep[] {
  const route = normalizePathname(pathname);
  if (route === "/" || route === "/solver") return EMPTY_GUIDE_STEPS;
  if (route === "/simulations/[id]") return SIMULATION_GUIDE;
  return GUIDES[route] ?? EMPTY_GUIDE_STEPS;
}

function guideStorageKey(pathname: string) {
  return `${STORAGE_PREFIX}:${normalizePathname(pathname)}`;
}

function wasSeen(pathname: string): boolean {
  try { return localStorage.getItem(guideStorageKey(pathname)) === "seen"; } catch { return false; }
}

function markSeen(pathname: string) {
  try { localStorage.setItem(guideStorageKey(pathname), "seen"); } catch { /* private storage: a replay remains available */ }
}

function resultIdFor(pathname: string): string | null {
  const match = /^\/simulations\/([^/]+)$/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

function positionFor(target: HTMLElement, bubble: HTMLElement | null): TourPosition {
  const rect = target.getBoundingClientRect();
  const bubbleRect = bubble?.getBoundingClientRect();
  return resolveTourPosition(
    { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    { width: bubbleRect?.width ?? 336, height: bubbleRect?.height ?? 270 },
    { width: window.innerWidth, height: window.innerHeight, padding: 16 },
  );
}

export function WorkspaceGuideReplay() {
  const pathname = usePathname() ?? "/";
  const resultId = resultIdFor(pathname);
  const useDedicatedGuide = pathname === "/" || pathname === "/solver" || Boolean(resultId && hasResultTour(resultId));
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(useDedicatedGuide ? "poro3d:replay-guided-tour" : WORKSPACE_GUIDE_REPLAY_EVENT))}
      aria-label="Show guide for this view"
      title="Show guide for this view"
      className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-subtle bg-transparent text-tertiary transition-colors hover:border-default hover:bg-hover hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent-primary)]"
    >
      <CircleHelp size={15} aria-hidden="true" />
    </button>
  );
}

export function WorkspaceGuide() {
  const pathname = usePathname() ?? "/";
  const steps = getWorkspaceGuideSteps(pathname);
  const [active, setActive] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [visibleTargets, setVisibleTargets] = useState<readonly string[]>([]);
  const [position, setPosition] = useState<TourPosition | null>(null);
  const [targetRect, setTargetRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [portalReady, setPortalReady] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  // Espelhos para ler o estado corrente dentro de observers sem recriá-los.
  const visibleTargetsRef = useRef<readonly string[]>([]);
  const stepIndexRef = useRef(0);
  stepIndexRef.current = stepIndex;
  /* Memorizado: um array novo a cada render recriaria o efeito que observa o
     DOM, e um MutationObserver desconectado na limpeza perde os registros que
     ainda não foram entregues — exatamente as mutações que precisamos ver. */
  const shownSteps = useMemo(
    () =>
      visibleTargets.length > 0
        ? steps.filter((step) => visibleTargets.includes(step.target))
        : steps,
    [steps, visibleTargets],
  );

  /* Só grava estado quando o valor muda de fato: o guia vive num portal dentro
     do <body>, então um `setState` por mutação do DOM realimentaria o próprio
     MutationObserver que o chamou. */
  const updatePosition = useCallback(() => {
    const step = shownSteps[stepIndex];
    if (!step) return;
    const target = document.querySelector<HTMLElement>(`[data-guide="${step.target}"]`);
    if (!target) return;
    const rect = target.getBoundingClientRect();
    setTargetRect((previous) =>
      previous &&
      previous.left === rect.left &&
      previous.top === rect.top &&
      previous.width === rect.width &&
      previous.height === rect.height
        ? previous
        : { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    );
    const next = positionFor(target, dialogRef.current);
    setPosition((previous) =>
      previous &&
      previous.left === next.left &&
      previous.top === next.top &&
      previous.placement === next.placement
        ? previous
        : next,
    );
  }, [stepIndex, shownSteps]);

  const findVisibleTargets = useCallback(
    () =>
      steps
        .filter((step) => document.querySelector(`[data-guide="${step.target}"]`))
        .map((step) => step.target),
    [steps],
  );

  /**
   * Os painéis de uma rota de dados chegam depois da primeira medição. Congelar
   * a lista de passos no `start` era o que produzia "1 / 1" em /surrogate e
   * "2 / 3" em /optimization: os alvos que ainda não existiam sumiam do guia
   * para sempre. Aqui a lista é recalculada enquanto o guia está aberto, e o
   * passo atual continua ancorado no MESMO alvo quando um passo anterior nasce.
   */
  const refreshVisibleSteps = useCallback(() => {
    const visible = findVisibleTargets();
    const previous = visibleTargetsRef.current;
    if (previous.length === visible.length && previous.every((t, i) => t === visible[i])) return;
    const currentTarget = previous[stepIndexRef.current];
    visibleTargetsRef.current = visible;
    setVisibleTargets(visible);
    if (currentTarget) {
      const nextIndex = visible.indexOf(currentTarget);
      if (nextIndex >= 0 && nextIndex !== stepIndexRef.current) setStepIndex(nextIndex);
    }
  }, [findVisibleTargets]);

  const start = useCallback((): boolean => {
    if (steps.length === 0) return false;
    const visibleSteps = findVisibleTargets();
    const first = visibleSteps[0];
    if (!first) return false;
    // Auto-start has no triggering control, so `document.activeElement` is
    // usually <body>. Return keyboard focus to the persistent help control in
    // that case; restoring it to body makes the completed guide feel like it
    // has swallowed focus.
    const currentFocus = document.activeElement;
    returnFocusRef.current = currentFocus instanceof HTMLElement && currentFocus !== document.body
      ? currentFocus
      : document.querySelector<HTMLElement>('button[aria-label="Show guide for this view"]');
    visibleTargetsRef.current = visibleSteps;
    setVisibleTargets(visibleSteps);
    setStepIndex(0);
    setActive(true);
    return true;
  }, [steps, findVisibleTargets]);

  const close = useCallback((persist: boolean) => {
    if (persist) markSeen(pathname);
    setActive(false);
    setPosition(null);
    setTargetRect(null);
    visibleTargetsRef.current = [];
    setVisibleTargets([]);
    requestAnimationFrame(() => returnFocusRef.current?.focus());
  }, [pathname]);

  useEffect(() => setPortalReady(true), []);

  useEffect(() => {
    const onReplay = () => start();
    window.addEventListener(WORKSPACE_GUIDE_REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(WORKSPACE_GUIDE_REPLAY_EVENT, onReplay);
  }, [start]);

  useEffect(() => {
    setActive(false);
    setPosition(null);
    setTargetRect(null);
    visibleTargetsRef.current = [];
    setVisibleTargets([]);
    const resultId = resultIdFor(pathname);
    if (steps.length === 0 || wasSeen(pathname) || (resultId && hasResultTour(resultId))) return;
    let disposed = false;
    let started = false;
    let timer: number | null = null;
    let attempts = 0;
    let observer: MutationObserver | null = null;
    const tryStart = () => {
      if (disposed || started || !start()) return false;
      started = true;
      if (timer !== null) window.clearTimeout(timer);
      observer?.disconnect();
      return true;
    };
    if (typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(() => {
        tryStart();
      });
    }
    observer?.observe(document.body, { childList: true, subtree: true });
    const retry = () => {
      if (tryStart()) return;
      attempts += 1;
      // Data panels can arrive after a route-level loading state. Poll for
      // three seconds, then let the MutationObserver keep waiting quietly
      // until the route unmounts or its first real anchor appears.
      if (attempts < 25) timer = window.setTimeout(retry, 120);
    };
    timer = window.setTimeout(retry, 0);
    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
      observer?.disconnect();
    };
  }, [pathname, start, steps.length]);

  useEffect(() => {
    if (!active) return;
    const step = shownSteps[stepIndex];
    const target = step && document.querySelector<HTMLElement>(`[data-guide="${step.target}"]`);
    if (!target) { close(false); return; }
    target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    const frame = requestAnimationFrame(() => {
      updatePosition();
      dialogRef.current?.focus();
    });
    const resize = () => updatePosition();
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", resize, true);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(target);
    // O conteúdo que chega depois desloca o alvo; sem observar a árvore inteira
    // o holofote fica desenhado sobre o retângulo antigo (um espaço vazio).
    observer?.observe(document.body);
    // Sincronamente, sem rAF: este efeito é recriado a cada render, e um quadro
    // agendado aqui seria cancelado pela própria limpeza antes de rodar. As
    // duas chamadas só gravam estado quando algo muda de fato, então a mutação
    // que o portal provoca não realimenta o observador.
    const mutations =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            refreshVisibleSteps();
            updatePosition();
          });
    mutations?.observe(document.body, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      mutations?.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", resize, true);
    };
  }, [active, close, stepIndex, shownSteps, updatePosition, refreshVisibleSteps]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); close(true); }
      if (event.key === "Tab") {
        const focusable = dialogRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), [href], input:not(:disabled), select:not(:disabled)") ?? [];
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, close]);

  if (!portalReady || !active || !position || !targetRect || !shownSteps[stepIndex]) return null;
  const step = shownSteps[stepIndex];
  const isLast = stepIndex === shownSteps.length - 1;
  const dialogStyle = { left: position.left, top: position.top } as CSSProperties;
  const spotlightStyle = { left: targetRect.left, top: targetRect.top, width: targetRect.width, height: targetRect.height } as CSSProperties;

  return createPortal(
    <div className="tour-layer" data-testid="workspace-guide-layer">
      <div className="tour-backdrop" data-testid="workspace-guide-backdrop" onClick={() => close(true)} />
      <div className="tour-spotlight" style={spotlightStyle} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${normalizePathname(pathname).replace(/\W+/g, " ").trim() || "Home"} guide`}
        tabIndex={-1}
        className={`tour-callout tour-callout--${position.placement}`}
        style={dialogStyle}
      >
        <span className="tour-callout__arrow" aria-hidden="true" />
        <div className="tour-callout__topline"><span>VIEW GUIDE</span><span>{stepIndex + 1} / {shownSteps.length}</span></div>
        <button type="button" className="tour-close" onClick={() => close(true)} aria-label="Close guide"><X size={16} /></button>
        <h2>{step.title}</h2>
        <p>{step.copy}</p>
        <div className="tour-callout__actions">
          <button type="button" className="tour-back" disabled={stepIndex === 0} onClick={() => setStepIndex((i) => Math.max(0, i - 1))}><ArrowLeft size={15} /> Back</button>
          <button type="button" className="tour-next" onClick={() => isLast ? close(true) : setStepIndex((i) => i + 1)}>{isLast ? "Finish guide" : <>Next <ArrowRight size={15} /></>}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
