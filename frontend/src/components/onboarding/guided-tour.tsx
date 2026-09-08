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

const REPLAY_EVENT = "poro3d:replay-guided-tour";

// Storage pode ser bloqueado por contexto privado. Estes dois estados vivem
// apenas na aba atual, mas evitam reabrir automaticamente ou perder a
// continuação enquanto o browser não permite persistência.
let memoryTourStatus: "completed" | "skipped" | null = null;
let memorySolverContinuation = false;

type TourMode = "home" | "solver";

type TourStep = {
  target: string;
  eyebrow: string;
  title: string;
  copy: string;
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
    copy: "The guided setup will point out the reservoir selector, the 3D preview, model inputs, and where a run begins. It never changes values or starts a simulation for you.",
  },
];

const SOLVER_STEPS: TourStep[] = [
  {
    target: "solver-reservoir",
    eyebrow: "01 / CHOOSE THE CASE",
    title: "Start from a documented field or a custom block.",
    copy: "Open-data choices provide geometry context and a preview. Coupled 3D FEM currently supports a confined block; the analytical route is a separate, explicitly labelled model.",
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
    eyebrow: "05 / RUN DELIBERATELY",
    title: "Start only when the case is ready.",
    copy: "Run Simulation uses the values already on screen. The guide never triggers it; you stay in control of when a calculation begins.",
  },
  {
    target: "solver-progress",
    eyebrow: "06 / CHECK THE RESPONSE",
    title: "Read progress, provenance, and results.",
    copy: "The status panel makes the calculation route and progress visible. When it finishes, inspect pressure, displacement, stress, and available result frames.",
  },
];

function stepsFor(mode: TourMode) {
  return mode === "home" ? HOME_STEPS : SOLVER_STEPS;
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

export function GuidedTour({ mode }: { mode: TourMode }) {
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
    window.requestAnimationFrame(() => {
      const returnTarget = returnFocusRef.current;
      const replay = document.querySelector<HTMLElement>("[data-tour-replay]");
      const usefulReturnTarget = returnTarget?.isConnected && returnTarget !== document.body
        ? returnTarget
        : replay;
      usefulReturnTarget?.focus();
    });
  }, []);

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
    setPosition(resolveTourPosition(rect, bubbleSize, {
      width: window.innerWidth,
      height: window.innerHeight,
      padding: 16,
    }));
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
    const onReplay = () => start(0);
    window.addEventListener(REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(REPLAY_EVENT, onReplay);
  }, [start]);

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
    clearContinueRequest();
    start(0);
  }, [mode, pathname, start]);

  useEffect(() => {
    if (!active) return;
    const frame = window.requestAnimationFrame(() => {
      const target = getTarget(step.target);
      if (!target) {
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
  }, [active, close, step.target, stepIndex, steps.length, updatePosition]);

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
      if (event.key === "ArrowLeft" && stepIndex > 0) setStepIndex((current) => current - 1);
      if (event.key === "ArrowRight") {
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
  }, [active, close, stepIndex, steps.length, updatePosition]);

  const next = () => {
    const nextStep = getNextTourStep(stepIndex, steps.length);
    if (nextStep !== null) {
      setStepIndex(nextStep);
      return;
    }
    if (mode === "home") {
      requestSolverContinuation();
      close();
      router.push("/solver");
      return;
    }
    close("completed");
  };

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
        <div className="tour-callout__actions">
          <button type="button" className="tour-back" onClick={() => setStepIndex((current) => Math.max(0, current - 1))} disabled={stepIndex === 0}>
            <ArrowLeft size={15} aria-hidden="true" /> Back
          </button>
          <button type="button" className="tour-next" onClick={next}>
            {stepIndex === steps.length - 1 ? (mode === "home" ? "Continue setup" : "Finish guide") : "Next"}
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
    , document.body,
  );
}
