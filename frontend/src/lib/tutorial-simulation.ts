import type { SimConfig } from "@/types/solver";

const RESULT_TOUR_KEY = "poro3d_onboarding_result_tour";
let pendingResultId: string | null = null;

/** A deliberately small, documented example for the first in-browser run. */
export function createTutorialConfig(): SimConfig {
  return {
    length: 1,
    width: 1,
    height: 10,
    rockId: "berea-sandstone",
    fluidId: "pure-water",
    elementType: "tet10",
    timeSteps: 12,
    totalTime: 100,
    tolerance: 1e-8,
    elementSize: 0.5,
    loadMagnitude: 1e6,
  };
}

export function requestResultTour(simulationId: string): void {
  pendingResultId = simulationId;
  try {
    sessionStorage.setItem(RESULT_TOUR_KEY, simulationId);
  } catch {
    // A browser can block storage; the in-memory handoff still works during navigation.
  }
}

export function hasResultTour(simulationId: string): boolean {
  if (pendingResultId === simulationId) return true;
  try {
    return sessionStorage.getItem(RESULT_TOUR_KEY) === simulationId;
  } catch {
    return false;
  }
}

export function clearResultTour(): void {
  pendingResultId = null;
  try {
    sessionStorage.removeItem(RESULT_TOUR_KEY);
  } catch {
    // Storage is optional for onboarding.
  }
}
