"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, RotateCcw, X } from "lucide-react";
import {
  TOUR_CONTINUE_KEY,
  canAutoStartTour,
  getNextTourStep,
  readTourStatus,
  resolveTourPosition,
  writeTourStatus,
  type TourPosition,
} from "@/lib/onboarding-tour";
import { clearResultTour, hasResultTour } from "@/lib/tutorial-simulation";

const REPLAY_EVENT = "poro3d:replay-guided-tour";

// Storage pode ser bloqueado por contexto privado. Estes dois estados vivem
// apenas na aba atual, mas evitam reabrir automaticamente ou perder a
// continuação enquanto o browser não permite persistência.
let memoryTourStatus: "completed" | "skipped" | null = null;
let memorySolverContinuation = false;

type TourMode = "home" | "solver" | "results";

export type SolverTutorialControls = {
  canPrepare: boolean;
  canRun: boolean;
  running: boolean;
  error: string | null;
  progress: number;
  prepare: () => boolean;
  run: () => void;
  stop: () => void;
};

type TourStep = {
  target: string;
  eyebrow: string;
  title: string;
  copy: string;
  action?: "prepare" | "run" | "wait";
};

const HOME_STEPS: TourStep[] = [
  {
    target: "home-introduction",
    eyebrow: "01 / THE PHYSICAL IDEA",
    title: "Rock and fluid respond together.",
    copy: "Think of a wet sponge: it has a solid structure and fluid in its pores. Reservoir rock also contains fluid. Changing its pressure can deform the rock, which changes the space available to the fluid.",
  },
  {
    target: "home-coupling",
    eyebrow: "02 / READ THE LOOP",
    title: "Follow pressure into deformation.",
    copy: "Read three connected fields: p is the pressure of fluid in the pores; u is how far the rock moves; σ describes internal force per area in the rock. The arrows show how the rock and fluid affect each other.",
  },
  {
    target: "home-workflow",
    eyebrow: "03 / BUILD A CASE",
    title: "Set up, solve, then inspect.",
    copy: "Choose a reservoir or geometry, describe materials and boundary conditions, run the available calculation route, and inspect fields through time.",
  },
  {
    target: "home-start-simulation",
    eyebrow: "04 / READY TO TRY",
    title: "Continue in the simulation workspace.",
    copy: "The guided setup will use a small, clearly labelled analytical example, run it on the application server, and then explain its 3D result view.",
  },
];

const SOLVER_STEPS: TourStep[] = [
  {
    target: "solver-reservoir",
    eyebrow: "01 / PREPARE AN EXAMPLE",
    title: "Load a small analytical learning case.",
    copy: "Use example fills a 1 × 1 × 10 m Berea block with 12 time steps. The hosted server solves the Terzaghi 1D model; the result is shown in the 3D viewer. Full 3D FEM is a separate compute mode.",
    action: "prepare",
  },
  {
    target: "reservoir-preview",
    eyebrow: "02 / INSPECT THE SHAPE",
    title: "Read the reservoir in three dimensions.",
    copy: "This preview is for orientation: rotate and inspect the chosen reservoir before setting a model. It is not a result and it does not alter your case.",
  },
  {
    target: "solver-materials",
    eyebrow: "03 / DEFINE MATERIALS",
    title: "Describe the rock and its fluid.",
    copy: "Material choices determine how readily the rock deforms and how fluid pressure travels through pore space. Use documented presets as a starting point, then review each assumption.",
  },
  {
    target: "solver-boundary",
    eyebrow: "04 / SET CONDITIONS",
    title: "Tell the model what is fixed, drained, and loaded.",
    copy: "Boundary conditions say which faces can move or drain. The load and time settings define the event you want to observe.",
  },
  {
    target: "solver-run",
    eyebrow: "05 / RUN THE EXAMPLE",
    title: "Run your first analytical simulation.",
    copy: "This sends the example to the hosted solver. The run button is enabled only after the inputs and compute connection are ready. You can cancel the request while waiting for the server.",
    action: "run",
  },
  {
    target: "solver-progress",
    eyebrow: "06 / FOLLOW THE CALCULATION",
    title: "Watch the actual calculation finish.",
    copy: "The status panel shows progress and provenance. When it completes, the guide will open this exact result and continue in its 3D viewer.",
    action: "wait",
  },
];

const RESULT_STEPS: TourStep[] = [
  {
    target: "result-view",
    eyebrow: "01 / RESULT VIEW",
    title: "Inspect the result in three dimensions.",
    copy: "Orbit, zoom, and fit this viewer to inspect the analytical response over the displayed block. This scene visualizes the first-run result, not a new calculation.",
  },
  {
    target: "result-fields",
    eyebrow: "02 / CHANGE THE FIELD",
    title: "Compare pressure, displacement, and stress.",
    copy: "Use this selector to change the field encoded by colour. The scale beside it gives the displayed range and unit.",
  },
  {
    target: "result-timeline",
    eyebrow: "03 / MOVE THROUGH TIME",
    title: "Read the response frame by frame.",
    copy: "The timeline moves through the saved time instants. Play controls let you observe consolidation as a sequence instead of a single image.",
  },
  {
    target: "result-summary",
    eyebrow: "04 / PROVENANCE",
    title: "Keep the model assumptions in view.",
    copy: "This first run uses the analytical Terzaghi 1D route. Return home when you are ready to configure a documented reservoir or a full FEM case.",
  },
];

function stepsFor(mode: TourMode) {
  if (mode === "home") return HOME_STEPS;
  return mode === "solver" ? SOLVER_STEPS : RESULT_STEPS;
}

function getTarget(name: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-tour="${name}"]`);
}

function readContinueRequest(): boolean {
  if (memorySolverContinuation) return true;
  try {
    return sessionStorage.getItem(TOUR_CONTINUE_KEY) === "solver";
  } catch {
    return false;
  }
}

function clearContinueRequest(): void {
  memorySolverContinuation = false;
  try {
    sessionStorage.removeItem(TOUR_CONTINUE_KEY);
  } catch {
    // A sessão persistida é opcional para o guia.
  }
}

/**
 * Leva a pessoa para `path`, mesmo quando a transição do App Router não é
 * confirmada.
 *
 * Medido no navegador (dev e imagem de produção): com o guia aberto na home,
 * `router.push("/solver")` chega a BUSCAR a rota — a requisição RSC sai e o
 * chunk da página é baixado — mas a transição, que o React trata como de baixa
 * prioridade, nunca é confirmada enquanto a home segue renderizando; a URL fica
 * em "/" e o botão "Continue setup" apenas fechava o guia. A navegação
 * client-side continua sendo a primeira tentativa (sem recarregar a aplicação);
 * se a URL não tiver mudado logo depois, recorremos à navegação completa do
 * navegador, que não depende do agendador do React. O `sessionStorage` com a
 * continuação sobrevive às duas.
 */
function leaveFor(router: { push: (path: string) => void }, path: string): void {
  router.push(path);
  if (typeof window === "undefined") return;
  window.setTimeout(() => {
    if (window.location.pathname !== path) window.location.assign(path);
  }, 900);
}

function requestSolverContinuation(): void {
  memorySolverContinuation = true;
  try {
    sessionStorage.setItem(TOUR_CONTINUE_KEY, "solver");
  } catch {
    // A navegação continua se a store falhar; apenas não retoma o guia opcional.
  }
}

export function GuidedTourReplay({ className = "" }: { className?: string }) {
  return (
    <button
      type="button"
      data-tour-replay
      className={`tour-replay ${className}`}
      onClick={() => window.dispatchEvent(new Event(REPLAY_EVENT))}
    >
      <RotateCcw size={14} aria-hidden="true" />
      Replay guide
    </button>
  );
}

export function GuidedTour({
  mode,
  solver,
  resultId,
  resultReady = false,
}: {
  mode: TourMode;
  solver?: SolverTutorialControls;
  resultId?: string;
  resultReady?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [active, setActive] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [hasScrolledPastHero, setHasScrolledPastHero] = useState(false);
  const [introductionVisible, setIntroductionVisible] = useState(false);
  const [position, setPosition] = useState<TourPosition | null>(null);
  const [bubbleSize, setBubbleSize] = useState({ width: 336, height: 210 });
  const [portalReady, setPortalReady] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const activeRef = useRef(false);
  const steps = stepsFor(mode);
  const step = steps[stepIndex];
  const dialogMounted = active && portalReady && position !== null;

  const close = useCallback((status?: "completed" | "skipped") => {
    activeRef.current = false;
    setActive(false);
    setPosition(null);
    if (status) {
      memoryTourStatus = status;
      writeTourStatus(status);
    }
    if (status && (mode === "results" || mode === "solver")) clearResultTour();
    if (status && mode === "solver") clearContinueRequest();
    window.requestAnimationFrame(() => {
      const returnTarget = returnFocusRef.current;
      const replay = document.querySelector<HTMLElement>("[data-tour-replay]");
      const usefulReturnTarget = returnTarget?.isConnected && returnTarget !== document.body
        ? returnTarget
        : replay;
      usefulReturnTarget?.focus();
    });
  }, [mode]);

  const start = useCallback((startAt = 0) => {
    returnFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    activeRef.current = true;
    setStepIndex(startAt);
    setActive(true);
  }, []);

  const updatePosition = useCallback(() => {
    if (!activeRef.current) return;
    const target = getTarget(steps[stepIndex]?.target);
    if (!target) return;
    const rect = target.getBoundingClientRect();
    const next = resolveTourPosition(rect, bubbleSize, {
      width: window.innerWidth,
      height: window.innerHeight,
      padding: 16,
    });
    // Posição IGUAL não vira novo estado. Este cálculo roda a cada evento de
    // scroll (com captura, ou seja, de qualquer contêiner) e a home anima o
    // seu; devolvendo sempre um objeto novo, o guia mantinha um fluxo contínuo
    // de re-renderizações de prioridade normal, e a transição do App Router —
    // que é de baixa prioridade — nunca era confirmada: com o guia aberto,
    // "Continue setup" e qualquer link da home BUSCAVAM a rota e não navegavam.
    setPosition((current) =>
      current
        && current.left === next.left
        && current.top === next.top
        && current.placement === next.placement
        ? current
        : next,
    );
  }, [bubbleSize, stepIndex, steps]);

  useEffect(() => setPortalReady(true), []);

  useEffect(() => {
    if (!dialogMounted || !dialogRef.current) return;
    const dialog = dialogRef.current;
    const measure = () => {
      const next = { width: dialog.offsetWidth, height: dialog.offsetHeight };
      setBubbleSize((current) => current.width === next.width && current.height === next.height ? current : next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(dialog);
    return () => observer.disconnect();
  }, [dialogMounted, stepIndex]);

  useEffect(() => {
    if (dialogMounted) dialogRef.current?.focus();
  }, [dialogMounted, stepIndex]);

  useEffect(() => {
    const onReplay = () => {
      if (mode === "solver" && solver?.running) return;
      start(0);
    };
    window.addEventListener(REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(REPLAY_EVENT, onReplay);
  }, [mode, solver?.running, start]);

  useEffect(() => {
    if (mode !== "home") return;
    const scrollRoot = document.querySelector<HTMLElement>("[data-tour-scroll-root='home']");
    const introduction = getTarget("home-introduction");
    if (!scrollRoot || !introduction) return;

    const onScroll = () => setHasScrolledPastHero(scrollRoot.scrollTop > 24);
    onScroll();
    const observer = new IntersectionObserver(
      ([entry]) => setIntroductionVisible(entry.isIntersecting),
      { root: scrollRoot, threshold: 0.2 },
    );
    observer.observe(introduction);
    scrollRoot.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      scrollRoot.removeEventListener("scroll", onScroll);
    };
  }, [mode]);

  useEffect(() => {
    if (mode !== "home" || active) return;
    if (canAutoStartTour({
      status: readTourStatus() ?? memoryTourStatus,
      hasScrolledPastHero,
      introductionVisible,
    })) start(0);
  }, [active, hasScrolledPastHero, introductionVisible, mode, start]);

  useEffect(() => {
    if (mode !== "solver" || pathname !== "/solver" || !readContinueRequest()) return;
    // Keep the handoff until the user acts. Route transitions can mount this
    // component more than once before its dialog becomes usable.
    start(0);
  }, [mode, pathname, start]);

  useEffect(() => {
    if (mode !== "results" || active || !resultId || !resultReady || !hasResultTour(resultId)) return;
    start(0);
  }, [active, mode, resultId, resultReady, start]);

  useEffect(() => {
    if (!active) return;
    const frame = window.requestAnimationFrame(() => {
      const target = getTarget(step.target);
      if (!target) {
        if (step.action) {
          // Never skip a real action merely because the matching UI unmounted.
          close("skipped");
          return;
        }
        const next = getNextTourStep(stepIndex, steps.length);
        if (next === null) close();
        else setStepIndex(next);
        return;
      }
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "center",
        inline: "nearest",
      });
      updatePosition();
      dialogRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [active, close, step.action, step.target, stepIndex, steps.length, updatePosition]);

  useEffect(() => {
    if (active) updatePosition();
  }, [active, bubbleSize, updatePosition]);

  useEffect(() => {
    if (!active) return;
    const handleViewportChange = () => updatePosition();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close("skipped");
      if (event.key === "Tab") {
        const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
          "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])",
        );
        if (focusable && focusable.length > 0) {
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          const focusOutsideDialog = !dialogRef.current?.contains(document.activeElement);
          if (focusOutsideDialog) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          } else if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }
      }
      if (event.key === "ArrowLeft" && stepIndex > 0 && !solver?.running) setStepIndex((current) => current - 1);
      // Keyboard navigation is intentionally descriptive only. It must not
      // load an example, submit a calculation, or skip its live progress.
      if (event.key === "ArrowRight" && !step.action) {
        const next = getNextTourStep(stepIndex, steps.length);
        if (next !== null) setStepIndex(next);
      }
    };
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [active, close, solver?.running, step.action, stepIndex, steps.length, updatePosition]);

  const next = () => {
    if (step.action === "prepare") {
      if (!solver?.canPrepare || !solver.prepare()) return;
      clearContinueRequest();
      setStepIndex((current) => current + 1);
      return;
    }
    if (step.action === "run") {
      if (!solver?.canRun) return;
      solver.run();
      setStepIndex((current) => current + 1);
      return;
    }
    if (step.action === "wait") return;
    const nextStep = getNextTourStep(stepIndex, steps.length);
    if (nextStep !== null) {
      setStepIndex(nextStep);
      return;
    }
    if (mode === "home") {
      requestSolverContinuation();
      // O status é gravado ANTES de navegar (é o que `close` faz aqui). Sem
      // ele, `readTourStatus()` ficava `null` e, enquanto a rota dinâmica
      // /solver montava, o auto-início via `canAutoStartTour` reabria o guia da
      // home no passo 1 por cima da navegação; e quem abandonasse o fluxo já no
      // /solver via o guia da home outra vez. A navegação em si é `leaveFor`,
      // que não confia só na transição do App Router — ver o comentário lá.
      close("completed");
      leaveFor(router, "/solver");
      return;
    }
    if (mode === "results") {
      close("completed");
      leaveFor(router, "/");
      return;
    }
    close("completed");
  };

  const nextLabel = (() => {
    if (step.action === "prepare") return "Use example";
    if (step.action === "run") return "Run my first simulation";
    if (step.action === "wait") {
      if (solver?.running) return solver.progress > 0 ? `Running ${Math.round(solver.progress)}%` : 'Computing on server';
      if (solver?.error) return "Retry simulation";
      if (solver?.progress === 100) return "Opening results";
      return "Waiting for results";
    }
    if (stepIndex === steps.length - 1) {
      if (mode === "home") return "Continue setup";
      return mode === "results" ? "Finish and return home" : "Finish guide";
    }
    return "Next";
  })();

  const nextDisabled =
    (step.action === "prepare" && !solver?.canPrepare) ||
    (step.action === "run" && !solver?.canRun) ||
    (step.action === "wait" && (!solver?.error || !solver.canRun));

  const retry = step.action === "wait" && !!solver?.error;
  const handleNext = retry
    ? () => {
      if (!solver?.canRun) return;
      solver.run();
    }
    : next;

  if (!active || !position || !portalReady) return null;
  const target = getTarget(step.target);
  const targetRect = target?.getBoundingClientRect();

  const arrowLeft = targetRect
    ? Math.min(Math.max(22, targetRect.left + targetRect.width / 2 - position.left), bubbleSize.width - 22)
    : bubbleSize.width / 2;

  return createPortal(
    <div className="tour-layer" aria-live="polite">
      <div data-testid="tour-backdrop" className="tour-backdrop" aria-hidden="true" />
      {targetRect ? (
        <div
          className="tour-spotlight"
          aria-hidden="true"
          style={{ left: targetRect.left - 8, top: targetRect.top - 8, width: targetRect.width + 16, height: targetRect.height + 16 }}
        />
      ) : null}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="guided-tour-title"
        aria-describedby="guided-tour-copy"
        tabIndex={-1}
        className={`tour-callout tour-callout--${position.placement}`}
          style={{ left: position.left, top: position.top, "--tour-arrow-left": `${arrowLeft}px` } as CSSProperties}
      >
        <div className="tour-callout__arrow" aria-hidden="true" />
        <div className="tour-callout__topline">
          <span>{step.eyebrow}</span>
          <span>{stepIndex + 1} / {steps.length}</span>
        </div>
        <button type="button" className="tour-close" onClick={() => close("skipped")} aria-label="Skip guided tour">
          <X size={16} aria-hidden="true" />
        </button>
        <h2 id="guided-tour-title">{step.title}</h2>
        <p id="guided-tour-copy">{step.copy}</p>
        {step.action === "wait" && solver?.error ? (
          <p role="alert" className="mt-2 text-[length:var(--text-xs)] leading-relaxed text-error">
            {solver.error}
          </p>
        ) : null}
        <div className="tour-callout__actions">
          <button type="button" className="tour-back" onClick={() => setStepIndex((current) => Math.max(0, current - 1))} disabled={stepIndex === 0 || !!solver?.running}>
            <ArrowLeft size={15} aria-hidden="true" /> Back
          </button>
          {step.action === "wait" && solver?.running ? (
            <button type="button" className="tour-back" onClick={solver.stop}>
              Stop simulation
            </button>
          ) : null}
          <button type="button" className="tour-next" onClick={handleNext} disabled={nextDisabled}>
            {nextLabel}
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
    , document.body,
  );
}
