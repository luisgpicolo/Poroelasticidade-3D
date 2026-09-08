export const TOUR_STORAGE_KEY = "poro3d_onboarding_tour";
export const TOUR_CONTINUE_KEY = "poro3d_onboarding_continue_solver";

export type TourStatus = "completed" | "skipped";

export type TourPosition = {
  left: number;
  top: number;
  placement: "top" | "bottom";
};

type Rect = Pick<DOMRect, "left" | "top" | "width" | "height">;
type Size = { width: number; height: number };
type Viewport = Size & { padding: number };

export function readTourStatus(storage?: Pick<Storage, "getItem">): TourStatus | null {
  try {
    const store = storage ?? window.localStorage;
    const value = store.getItem(TOUR_STORAGE_KEY);
    return value === "completed" || value === "skipped" ? value : null;
  } catch {
    return null;
  }
}

export function writeTourStatus(status: TourStatus, storage?: Pick<Storage, "setItem">): void {
  try {
    const store = storage ?? window.localStorage;
    store.setItem(TOUR_STORAGE_KEY, status);
  } catch {
    // O armazenamento é só conveniência: uma store indisponível no modo
    // privado nunca pode impedir o uso da área científica.
  }
}

export function canAutoStartTour({
  status,
  hasScrolledPastHero,
  introductionVisible,
}: {
  status: TourStatus | null;
  hasScrolledPastHero: boolean;
  introductionVisible: boolean;
}): boolean {
  return status === null && hasScrolledPastHero && introductionVisible;
}

export function getNextTourStep(current: number, length: number): number | null {
  const next = current + 1;
  return next < length ? next : null;
}

export function resolveTourPosition(target: Rect, bubble: Size, viewport: Viewport): TourPosition {
  const gap = 14;
  const preferredTop = target.top + target.height + gap;
  const fitsBelow = preferredTop + bubble.height <= viewport.height - viewport.padding;
  const placement = fitsBelow ? "bottom" : "top";
  const top = placement === "bottom"
    ? preferredTop
    : Math.max(viewport.padding, target.top - bubble.height - gap);
  const desiredLeft = target.left + target.width / 2 - bubble.width / 2;
  const left = Math.min(
    Math.max(viewport.padding, desiredLeft),
    Math.max(viewport.padding, viewport.width - bubble.width - viewport.padding),
  );

  return { left, top, placement };
}
