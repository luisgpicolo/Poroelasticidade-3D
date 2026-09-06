import { confinedPoint, type confinedConstants } from './confined-consolidation';

/** Lossless analytical field representation. Geometry and times are stored once;
 * each requested frame uses the original equation, never temporal interpolation. */
export interface AnalyticalFrames {
  version: 1;
  constants: ReturnType<typeof confinedConstants>;
  load: number;
  heights: number[];
  normalizedZ: number[];
}

interface FrameMesh {
  time_steps: number[];
  fields: Record<string, number[][]>;
  analytical_frames?: AnalyticalFrames;
}

const fieldNames = ['displacement', 'pressure', 'von_mises'] as const;
const hydrated = new WeakSet<object>();

/** Restore array-index access after JSON transport. Only two evaluated frames
 * are retained, regardless of the number of time steps. The arrays serialize as
 * [] because analytical_frames is their complete, lossless representation. */
export function hydrateAnalyticalFrames<T extends FrameMesh>(mesh: T): T {
  const source = mesh.analytical_frames;
  if (!source || hydrated.has(mesh)) return mesh;
  if (source.version !== 1 || !Number.isFinite(source.load) || source.load < 0 ||
      !source.constants || !Object.values(source.constants).every(Number.isFinite) ||
      !['G', 'Kv', 'inverseM', 'storage', 'cv', 'gamma', 'alpha', 'Kf', 'Ks'].every(
        key => Number.isFinite(source.constants[key as keyof typeof source.constants])) ||
      source.constants.Kv <= 0 || source.constants.G <= 0 || source.constants.cv < 0 ||
      !Array.isArray(source.heights) || !Array.isArray(source.normalizedZ) ||
      source.heights.length === 0 || source.heights.length !== source.normalizedZ.length ||
      source.heights.some(h => !Number.isFinite(h) || h <= 0) ||
      source.normalizedZ.some(z => !Number.isFinite(z) || z < -1e-12 || z > 1 + 1e-12) ||
      !Array.isArray(mesh.time_steps) || !mesh.time_steps.length ||
      mesh.time_steps.some((t, i) => !Number.isFinite(t) || t < 0 || (i > 0 && t <= mesh.time_steps[i - 1]))) {
    throw new Error('Invalid analytical frame representation');
  }
  const cache = new Map<number, Record<string, number[]>>();
  const frameAt = (step: number) => {
    const cached = cache.get(step);
    if (cached) return cached;
    const frame: Record<string, number[]> = { displacement: [], pressure: [], von_mises: [] };
    for (let i = 0; i < source.heights.length; i++) {
      const point = confinedPoint(source.constants, source.load, source.heights[i],
        source.normalizedZ[i], mesh.time_steps[step]);
      frame.displacement.push(point.uz);
      frame.pressure.push(point.p);
      frame.von_mises.push(point.vm);
    }
    if (cache.size >= 2) cache.delete(cache.keys().next().value!);
    cache.set(step, frame);
    return frame;
  };
  for (const name of fieldNames) {
    const steps: number[][] = new Array(mesh.time_steps.length);
    for (let step = 0; step < steps.length; step++) {
      Object.defineProperty(steps, step, { enumerable: true, get: () => frameAt(step)[name] });
    }
    Object.defineProperty(steps, 'toJSON', { value: () => [] });
    mesh.fields[name] = steps;
  }
  hydrated.add(mesh);
  return mesh;
}

/** These confined-column fields are monotone in time at each node under a
 * constant compressive load. Their extrema over a run therefore occur at its
 * endpoints. FEM fields have no such guarantee and use every supplied frame. */
export function meshFieldRange(mesh: FrameMesh | null, field: string) {
  const steps = mesh?.fields[field] ?? [];
  const frames = mesh?.analytical_frames && steps.length
    ? [steps[0], steps[steps.length - 1]] : steps;
  let min = Infinity, max = -Infinity;
  for (const values of frames) for (const v of values) if (Number.isFinite(v)) {
    min = Math.min(min, v); max = Math.max(max, v);
  }
  return { min, max };
}
