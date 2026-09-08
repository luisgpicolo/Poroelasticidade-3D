import type { SimConfig } from "@/types/solver";

/**
 * Limits for the interactive educational service. Geometry bounds protect the
 * input contract; the separate FEM cell budget protects compute resources.
 */
export const SIMULATION_LIMITS = {
  dimension: { min: 0.1, max: 1_000_000, unit: "m" },
  loadMagnitude: { min: 0, max: 100_000_000, unit: "Pa" },
  totalTime: { min: 1, max: 31_536_000, unit: "s" },
  timeSteps: { min: 1, max: 500 },
  tolerance: { min: 1e-12, max: 1e-3 },
  elementSize: { min: 0.01, max: 1_000_000, unit: "m" },
  fluidBulkModulus: { min: 100_000, max: 1_000_000_000_000, unit: "Pa" },
  // Application resource budget, not a geological or material constraint.
  // Tet10 expands each structured cell into several tets and quadratic DOFs.
  maxFemCells: 5_000,
} as const;

export type SimulationFieldError = Partial<Record<
  "length" | "width" | "height" | "loadMagnitude" | "totalTime" | "timeSteps" | "tolerance" | "elementSize" | "fluidBulkModulus",
  string
>>;

export interface ValidationOptions {
  /** The analytical renderer does not allocate a 3D FEM mesh. */
  enforceMeshBudget?: boolean;
}

function readable(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 12 }).format(value);
}

/** English display format for read-ready inputs; edit mode keeps plain digits. */
export function formatSimulationNumber(value: number): string {
  return Number.isFinite(value) ? readable(value) : "";
}

/**
 * Accepts English grouping and an unambiguous decimal comma without coercing
 * malformed strings. A single comma followed by three digits remains grouping.
 */
export function parseSimulationNumber(raw: string): number | null {
  const compact = raw.trim().replaceAll(" ", "");
  if (!compact) return null;
  let normalized = compact;
  const commaCount = (compact.match(/,/g) ?? []).length;
  const dotCount = (compact.match(/\./g) ?? []).length;
  if (commaCount && dotCount) {
    const decimalIndex = Math.max(compact.lastIndexOf(","), compact.lastIndexOf("."));
    const decimal = compact[decimalIndex];
    normalized = compact.replace(decimal === "," ? /\./g : /,/g, "").replace(decimal, ".");
  } else if (commaCount) {
    const groups = compact.split(",");
    const commaIsGrouping = groups.length > 1 && groups.slice(1).every((group) => /^\d{3}$/.test(group));
    normalized = commaIsGrouping ? compact.replaceAll(",", "") : compact.replace(",", ".");
  }
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

function readablePressure(value: number): string {
  return `${readable(value / 1_000_000)} MPa`;
}

function finiteInRange(
  value: number | undefined,
  min: number,
  max: number,
  label: string,
  unit: string,
): string | undefined {
  if (!Number.isFinite(value)) return `${label} must be a finite number.`;
  if (value! < min || value! > max) {
    const suffix = unit ? ` ${unit}` : "";
    return `${label} must be between ${readable(min)}${suffix} and ${readable(max)}${suffix}.`;
  }
  return undefined;
}

export function estimateStructuredCellCount(
  length: number,
  width: number,
  height: number,
  elementSize: number,
): number {
  if (![length, width, height, elementSize].every(Number.isFinite) || elementSize <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.ceil(length / elementSize) * Math.ceil(width / elementSize) * Math.ceil(height / elementSize);
}

/** Finds the coarsest necessary uniform spacing for an interactive FEM job. */
export function suggestElementSizeForBudget(
  length: number,
  width: number,
  height: number,
  budget = SIMULATION_LIMITS.maxFemCells,
): number {
  const volume = length * width * height;
  if (![length, width, height, volume].every(Number.isFinite) || volume <= 0) {
    return SIMULATION_LIMITS.elementSize.min;
  }

  let low = Math.max(SIMULATION_LIMITS.elementSize.min, Math.cbrt(volume / budget));
  let high = Math.max(low, length, width, height);
  while (estimateStructuredCellCount(length, width, height, high) > budget) high *= 2;
  for (let i = 0; i < 48; i += 1) {
    const mid = (low + high) / 2;
    if (estimateStructuredCellCount(length, width, height, mid) <= budget) high = mid;
    else low = mid;
  }
  return high;
}

export function validateSimConfig(
  cfg: SimConfig,
  { enforceMeshBudget = false }: ValidationOptions = {},
): SimulationFieldError {
  const errors: SimulationFieldError = {};
  const { dimension, loadMagnitude, totalTime, timeSteps, tolerance, elementSize, fluidBulkModulus } = SIMULATION_LIMITS;

  errors.length = finiteInRange(cfg.length, dimension.min, dimension.max, "Length", dimension.unit);
  errors.width = finiteInRange(cfg.width, dimension.min, dimension.max, "Width", dimension.unit);
  errors.height = finiteInRange(cfg.height, dimension.min, dimension.max, "Height", dimension.unit);
  errors.loadMagnitude = !Number.isFinite(cfg.loadMagnitude)
    ? "Load magnitude must be a finite number."
    : cfg.loadMagnitude < loadMagnitude.min || cfg.loadMagnitude > loadMagnitude.max
      ? `Load magnitude must be between ${readablePressure(loadMagnitude.min)} and ${readablePressure(loadMagnitude.max)}.`
      : undefined;
  errors.totalTime = finiteInRange(cfg.totalTime, totalTime.min, totalTime.max, "Total time", totalTime.unit);
  errors.tolerance = finiteInRange(cfg.tolerance, tolerance.min, tolerance.max, "Tolerance", "");
  errors.elementSize = finiteInRange(cfg.elementSize, elementSize.min, elementSize.max, "Element size", elementSize.unit);

  if (!Number.isFinite(cfg.timeSteps)) errors.timeSteps = "Time steps must be a finite whole number.";
  else if (!Number.isInteger(cfg.timeSteps)) errors.timeSteps = "Time steps must be a whole number.";
  else if (cfg.timeSteps < timeSteps.min || cfg.timeSteps > timeSteps.max) {
    errors.timeSteps = `Time steps must be between ${timeSteps.min} and ${timeSteps.max}.`;
  }

  if (cfg.fluidBulkModulus !== undefined) {
    errors.fluidBulkModulus = finiteInRange(
      cfg.fluidBulkModulus,
      fluidBulkModulus.min,
      fluidBulkModulus.max,
      "Fluid bulk modulus",
      fluidBulkModulus.unit,
    );
  }

  if (
    enforceMeshBudget &&
    !errors.length && !errors.width && !errors.height && !errors.elementSize
  ) {
    const cells = estimateStructuredCellCount(cfg.length, cfg.width, cfg.height, cfg.elementSize);
    if (cells > SIMULATION_LIMITS.maxFemCells) {
      errors.elementSize =
        `This geometry estimates ${readable(cells)} cells. The interactive application budget is ` +
        `${readable(SIMULATION_LIMITS.maxFemCells)} structured cells; increase element size.`;
    }
  }

  return Object.fromEntries(Object.entries(errors).filter(([, message]) => message)) as SimulationFieldError;
}

export function assertValidSimConfig(cfg: SimConfig, options?: ValidationOptions): void {
  const errors = validateSimConfig(cfg, options);
  const messages = Object.values(errors);
  if (messages.length > 0) {
    throw new Error(`Invalid simulation configuration: ${messages.join(" ")}`);
  }
}

export interface AnalyticalValidationError {
  field: string;
  message: string;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rawNumber(
  errors: AnalyticalValidationError[],
  source: UnknownRecord,
  key: string,
  field: string,
  min: number,
  max: number,
  unit: string,
  { integer = false, exclusiveMin = false }: { integer?: boolean; exclusiveMin?: boolean } = {},
): void {
  const value = source[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    errors.push({ field, message: `${field} must be a finite number.` });
    return;
  }
  if (integer && !Number.isInteger(value)) {
    errors.push({ field, message: `${field} must be a whole number.` });
    return;
  }
  if ((exclusiveMin ? value <= min : value < min) || value > max) {
    const lower = exclusiveMin ? `greater than ${readable(min)}` : `between ${readable(min)} and ${readable(max)}`;
    errors.push({ field, message: `${field} must be ${lower}${exclusiveMin ? ` and at most ${readable(max)}` : ""} ${unit}.`.trim() });
  }
}

function requireRecord(errors: AnalyticalValidationError[], source: UnknownRecord, key: string): UnknownRecord | null {
  const value = source[key];
  if (!isRecord(value)) {
    errors.push({ field: key, message: `${key} must be an object.` });
    return null;
  }
  return value;
}

function validateNumberGrid(
  errors: AnalyticalValidationError[],
  value: unknown,
  field: string,
  constraints: { min?: number; max?: number; integer?: boolean; exclusiveMin?: boolean; minRows?: number; minCols?: number } = {},
): { rows: number; cols: number } | null {
  const minRows = constraints.minRows ?? 2;
  const minCols = constraints.minCols ?? 2;
  if (!Array.isArray(value) || value.length < minRows || value.length > 256) {
    errors.push({ field, message: `${field} must have ${minRows}–256 rows.` });
    return null;
  }
  let cols: number | null = null;
  for (const row of value) {
    if (!Array.isArray(row) || row.length < minCols || row.length > 256) {
      errors.push({ field, message: `${field} rows must each have ${minCols}–256 values.` });
      return null;
    }
    if (cols !== null && row.length !== cols) {
      errors.push({ field, message: `${field} rows must have a consistent length.` });
      return null;
    }
    cols = row.length;
    if (!row.every((cell) => {
      if (typeof cell !== "number" || !Number.isFinite(cell)) return false;
      if (constraints.integer && !Number.isInteger(cell)) return false;
      if (constraints.min !== undefined && (constraints.exclusiveMin ? cell <= constraints.min : cell < constraints.min)) return false;
      return constraints.max === undefined || cell <= constraints.max;
    })) {
      errors.push({ field, message: `${field} contains a value outside its accepted range.` });
      return null;
    }
  }
  return { rows: value.length, cols: cols! };
}

/**
 * Strict contract validator for the server-side analytical endpoint. It never
 * coerces strings or fills missing values, so invalid requests cannot quietly
 * turn into a different simulation.
 */
export function validateAnalyticalConfig(raw: unknown): AnalyticalValidationError[] {
  const errors: AnalyticalValidationError[] = [];
  if (!isRecord(raw)) return [{ field: "body", message: "Request body must be a JSON object." }];

  const geometry = requireRecord(errors, raw, "geometry");
  if (geometry) {
    rawNumber(errors, geometry, "length", "geometry.length", SIMULATION_LIMITS.dimension.min, SIMULATION_LIMITS.dimension.max, "m");
    rawNumber(errors, geometry, "width", "geometry.width", SIMULATION_LIMITS.dimension.min, SIMULATION_LIMITS.dimension.max, "m");
    rawNumber(errors, geometry, "height", "geometry.height", SIMULATION_LIMITS.dimension.min, SIMULATION_LIMITS.dimension.max, "m");
  }

  const material = requireRecord(errors, raw, "material");
  if (material) {
    rawNumber(errors, material, "young_modulus", "material.young_modulus", 1e6, 1e12, "Pa", { exclusiveMin: true });
    rawNumber(errors, material, "poisson_ratio", "material.poisson_ratio", -0.99, 0.499, "", { exclusiveMin: true });
    rawNumber(errors, material, "permeability", "material.permeability", 1e-22, 1e-8, "m²", { exclusiveMin: true });
    rawNumber(errors, material, "biot_coefficient", "material.biot_coefficient", 0, 1, "");
    rawNumber(errors, material, "porosity", "material.porosity", 0, 1, "", { exclusiveMin: true });
    rawNumber(errors, material, "fluid_viscosity", "material.fluid_viscosity", 1e-6, 10, "Pa·s", { exclusiveMin: true });
    if ("fluid_bulk_modulus" in material) rawNumber(errors, material, "fluid_bulk_modulus", "material.fluid_bulk_modulus", 1e3, 1e13, "Pa", { exclusiveMin: true });
    if ("grain_bulk_modulus" in material) rawNumber(errors, material, "grain_bulk_modulus", "material.grain_bulk_modulus", 1e6, 1e13, "Pa", { exclusiveMin: true });
  }

  const solver = requireRecord(errors, raw, "solver");
  if (solver) {
    rawNumber(errors, solver, "total_time", "solver.total_time", SIMULATION_LIMITS.totalTime.min, SIMULATION_LIMITS.totalTime.max, "s");
    rawNumber(errors, solver, "time_steps", "solver.time_steps", SIMULATION_LIMITS.timeSteps.min, SIMULATION_LIMITS.timeSteps.max, "", { integer: true });
  }

  rawNumber(errors, raw, "load_magnitude", "load_magnitude", SIMULATION_LIMITS.loadMagnitude.min, SIMULATION_LIMITS.loadMagnitude.max, "Pa");
  const elementType = raw.element_type;
  if (typeof elementType !== "string" || !["tet4", "tet10", "hex8", "hex27"].includes(elementType)) {
    errors.push({ field: "element_type", message: "element_type must be tet4, tet10, hex8, or hex27." });
  }

  if ("structure" in raw && raw.structure !== undefined) {
    const structure = isRecord(raw.structure) ? raw.structure : null;
    if (!structure) errors.push({ field: "structure", message: "structure must be an object." });
    else if ("heightmap" in structure && structure.heightmap !== undefined) {
      const heightmap = isRecord(structure.heightmap) ? structure.heightmap : null;
      if (!heightmap) errors.push({ field: "structure.heightmap", message: "structure.heightmap must be an object." });
      else {
        const top = validateNumberGrid(
          errors,
          heightmap.top,
          "structure.heightmap.top",
          { min: -SIMULATION_LIMITS.dimension.max, max: SIMULATION_LIMITS.dimension.max },
        );
        const thickness = validateNumberGrid(
          errors,
          heightmap.thickness,
          "structure.heightmap.thickness",
          { min: 0, max: SIMULATION_LIMITS.dimension.max },
        );
        if (top && thickness && (top.rows !== thickness.rows || top.cols !== thickness.cols)) {
          errors.push({ field: "structure.heightmap", message: "Top and thickness grids must have matching dimensions." });
        }
        const active = "active" in heightmap && heightmap.active !== undefined
          ? validateNumberGrid(
            errors,
            heightmap.active,
            "structure.heightmap.active",
            { min: 0, max: 1, integer: true, minRows: 1, minCols: 1 },
          )
          : null;
        if (top && active && (active.rows !== top.rows - 1 || active.cols !== top.cols - 1)) {
            errors.push({ field: "structure.heightmap.active", message: "Active mask must be one cell smaller than the node grids." });
        }
        if (top && thickness && top.rows === thickness.rows && top.cols === thickness.cols &&
            (heightmap.active === undefined || (active && active.rows === top.rows - 1 && active.cols === top.cols - 1))) {
          const mask = heightmap.active as number[][] | undefined;
          const thicknessGrid = heightmap.thickness as number[][];
          let invalidThickness = false;
          for (let row = 0; row < top.rows - 1; row += 1) {
            for (let col = 0; col < top.cols - 1; col += 1) {
              if (mask && mask[row][col] === 0) continue;
              const corners = [
                thicknessGrid[row][col], thicknessGrid[row + 1][col],
                thicknessGrid[row][col + 1], thicknessGrid[row + 1][col + 1],
              ];
              if (corners.some((value) => value <= 0)) {
                invalidThickness = true;
                break;
              }
            }
            if (invalidThickness) break;
          }
          if (invalidThickness) {
            errors.push({
              field: "structure.heightmap.thickness",
              message: "Every active cell requires positive thickness at all four corners.",
            });
          }
        }
      }
    }
    if (structure && "relief_m" in structure) rawNumber(errors, structure, "relief_m", "structure.relief_m", 0, SIMULATION_LIMITS.dimension.max, "m");
    if (structure && "undulation_m" in structure) rawNumber(errors, structure, "undulation_m", "structure.undulation_m", 0, SIMULATION_LIMITS.dimension.max, "m");
    if (structure && "flank_thinning" in structure) rawNumber(errors, structure, "flank_thinning", "structure.flank_thinning", 0, 1, "");
    if (structure && "seed" in structure) rawNumber(errors, structure, "seed", "structure.seed", 0, 4_294_967_295, "", { integer: true });
  }

  return errors;
}

/** Strict FEM proxy contract, including the bounded structured-mesh request. */
export function validateFemConfig(raw: unknown): AnalyticalValidationError[] {
  const errors = validateAnalyticalConfig(raw);
  if (!isRecord(raw)) return errors;

  const solver = isRecord(raw.solver) ? raw.solver : null;
  if (!solver) return errors;
  rawNumber(errors, solver, "tolerance", "solver.tolerance", SIMULATION_LIMITS.tolerance.min, SIMULATION_LIMITS.tolerance.max, "");
  rawNumber(errors, solver, "element_size", "solver.element_size", SIMULATION_LIMITS.elementSize.min, SIMULATION_LIMITS.elementSize.max, "m");

  const geometry = isRecord(raw.geometry) ? raw.geometry : null;
  const length = geometry?.length;
  const width = geometry?.width;
  const height = geometry?.height;
  const elementSize = solver.element_size;
  if (
    typeof length === "number" && Number.isFinite(length) &&
    typeof width === "number" && Number.isFinite(width) &&
    typeof height === "number" && Number.isFinite(height) &&
    typeof elementSize === "number" && Number.isFinite(elementSize) && elementSize > 0
  ) {
    const cells = estimateStructuredCellCount(length, width, height, elementSize);
    if (cells > SIMULATION_LIMITS.maxFemCells) {
      errors.push({
        field: "solver.element_size",
        message: `This geometry estimates ${readable(cells)} cells. The interactive application budget is ${readable(SIMULATION_LIMITS.maxFemCells)} structured cells; increase element size.`,
      });
    }
  }
  return errors;
}
