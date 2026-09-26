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

type Frame = Record<(typeof fieldNames)[number], number[]>;

/* ── Evaluated-frame cache ────────────────────────────────────────────────
 * Each frame costs one closed-form evaluation per node (measured on Volve,
 * Tet10, 22,608 nodes, Node 22: 31 ms median, 63 ms p90, 130 ms worst at the
 * earliest times, where the series needs the most terms). Until 2026-09-26
 * only the last two frames were kept, so scrubbing back and forth or replaying
 * the animation re-evaluated every frame.
 *
 * The cache is shared by every mesh hydrated from the SAME representation (the
 * result page and the 3D stage resolve the mesh independently, so they hold two
 * objects for one run) and bounded by the number of evaluated values it holds,
 * not by frames: 8 million values (~64 MB of doubles) hold every frame of a
 * 100-step Volve run (101 × 67,824 values ≈ 55 MB), so a looped playback never
 * re-evaluates; the densest preset (Johansen, 41,481 nodes) keeps 64 frames.
 * The least recently used frame is evicted first, and the two most recent
 * frames are always kept so the frame on screen is never evicted by its
 * neighbour. Evicting only drops a cache: the same frame is re-evaluated from
 * the same equation, bit for bit. */
let valueBudget = 8_000_000;
const MIN_CACHED_FRAMES = 2;
const frameCache = new Map<string, { frame: Frame; values: number }>();
let cachedValues = 0;

/** A frame whose evaluation was started in idle time and not finished yet. */
interface PendingFrame { frame: Frame; next: number }
const pending = new Map<string, PendingFrame>();
const MAX_PENDING_FRAMES = 4;

/** Test and diagnostics hook: change the value budget, returning the previous one. */
export function setFrameCacheBudget(values: number): number {
  const previous = valueBudget;
  valueBudget = Math.max(0, values);
  evict();
  return previous;
}

/** Drop every evaluated frame (the representation itself is untouched). */
export function clearAnalyticalFrameCache(): void {
  frameCache.clear();
  pending.clear();
  cachedValues = 0;
}

function evict() {
  for (const [key, entry] of frameCache) {
    if (cachedValues <= valueBudget || frameCache.size <= MIN_CACHED_FRAMES) break;
    frameCache.delete(key);
    cachedValues -= entry.values;
  }
}

function remember(key: string, frame: Frame, nodes: number) {
  const values = nodes * fieldNames.length;
  frameCache.set(key, { frame, values });
  cachedValues += values;
  evict();
}

/** Content hash of a representation, so equal representations share frames. */
function fingerprint(source: AnalyticalFrames): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  const buffer = new Float64Array(1);
  const words = new Uint32Array(buffer.buffer);
  const mix = (value: number) => {
    buffer[0] = value;
    for (let w = 0; w < 2; w++) {
      a = Math.imul(a ^ words[w], 0x01000193);
      b = Math.imul(b ^ words[w], 0x85ebca6b) ^ (b >>> 13);
    }
  };
  for (const key of Object.keys(source.constants).sort()) mix(source.constants[key as keyof typeof source.constants]);
  mix(source.load);
  mix(source.heights.length);
  for (const h of source.heights) mix(h);
  for (const z of source.normalizedZ) mix(z);
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}.${source.heights.length}`;
}

interface Evaluator {
  source: AnalyticalFrames;
  times: number[];
  id: string;
}
const evaluators = new WeakMap<object, Evaluator>();

const frameKey = (ev: Evaluator, step: number) => `${ev.id}@${ev.times[step]}`;
const emptyFrame = (): PendingFrame => ({ frame: { displacement: [], pressure: [], von_mises: [] }, next: 0 });

function evaluateNodes(ev: Evaluator, step: number, job: PendingFrame, until: number) {
  const { source } = ev;
  const time = ev.times[step];
  const end = Math.min(until, source.heights.length);
  for (let i = job.next; i < end; i++) {
    const point = confinedPoint(source.constants, source.load, source.heights[i],
      source.normalizedZ[i], time);
    job.frame.displacement.push(point.uz);
    job.frame.pressure.push(point.p);
    job.frame.von_mises.push(point.vm);
  }
  job.next = end;
}

function frameAt(ev: Evaluator, step: number): Frame {
  const key = frameKey(ev, step);
  const cached = frameCache.get(key);
  if (cached) {
    frameCache.delete(key); // refresh recency
    frameCache.set(key, cached);
    return cached.frame;
  }
  // Finish an idle-time evaluation where it stopped, or start from node 0.
  const job = pending.get(key) ?? emptyFrame();
  pending.delete(key);
  evaluateNodes(ev, step, job, Infinity);
  remember(key, job.frame, ev.source.heights.length);
  return job.frame;
}

/** Restore array-index access after JSON transport. Each frame is evaluated
 * from the closed-form solution on first access and kept in a bounded cache
 * shared across meshes with the same representation. The arrays serialize as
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
  const ev: Evaluator = { source, times: mesh.time_steps.slice(), id: fingerprint(source) };
  for (const name of fieldNames) {
    const steps: number[][] = new Array(mesh.time_steps.length);
    for (let step = 0; step < steps.length; step++) {
      Object.defineProperty(steps, step, { enumerable: true, get: () => frameAt(ev, step)[name] });
    }
    Object.defineProperty(steps, 'toJSON', { value: () => [] });
    mesh.fields[name] = steps;
  }
  evaluators.set(mesh, ev);
  hydrated.add(mesh);
  return mesh;
}

/** Is this frame already evaluated? Always true for meshes that carry arrays. */
export function isFrameReady(mesh: object | null | undefined, step: number): boolean {
  const ev = mesh ? evaluators.get(mesh) : undefined;
  if (!ev) return true;
  return step < 0 || step >= ev.times.length || frameCache.has(frameKey(ev, step));
}

const MIN_SLICE_MS = 4;
const MAX_SLICE_MS = 12;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

interface IdleDeadlineLike { timeRemaining: () => number }
type IdleWindow = Window & {
  requestIdleCallback?: (cb: (d: IdleDeadlineLike) => void, o?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

function scheduleIdle(callback: (deadline: IdleDeadlineLike) => void): () => void {
  const w = typeof window !== 'undefined' ? window as IdleWindow : undefined;
  if (w?.requestIdleCallback && w.cancelIdleCallback) {
    const id = w.requestIdleCallback(callback, { timeout: 120 });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = setTimeout(() => {
    const started = now();
    callback({ timeRemaining: () => Math.max(0, 8 - (now() - started)) });
  }, 0);
  return () => clearTimeout(id);
}

/**
 * Evaluate upcoming frames in small slices of idle time, so playback finds
 * them in the cache instead of evaluating the closed-form solution for every
 * node inside the render that shows them. Each slice lasts 4–12 ms (the idle
 * deadline, clamped), so orbiting stays responsive. If
 * the viewer asks for a frame before its slices finish, the synchronous access
 * resumes from the last evaluated node — no work is repeated.
 *
 * No-op for meshes that already carry every frame (FEM results). Returns a
 * cancel function; cancelling keeps the partially evaluated nodes for reuse.
 */
export function prefetchAnalyticalFrames(mesh: object | null | undefined, steps: number[]): () => void {
  const ev = mesh ? evaluators.get(mesh) : undefined;
  if (!ev) return () => {};
  const queue = steps.filter(step => Number.isInteger(step) && step >= 0 && step < ev.times.length);
  const nodes = ev.source.heights.length;
  const CHUNK = 256;
  let cancelled = false;
  let cancelIdle: () => void = () => {};
  const work = (deadline: IdleDeadlineLike) => {
    if (cancelled) return;
    // A slice uses the idle time the browser offers, but never less than
    // MIN_SLICE_MS (a callback forced by its timeout reports 0 ms remaining
    // while the 3D stage renders continuously, and must still make progress)
    // nor more than MAX_SLICE_MS (orbiting stays responsive).
    const sliceEnd = now() + Math.min(MAX_SLICE_MS, Math.max(MIN_SLICE_MS, deadline.timeRemaining()));
    while (queue.length) {
      const step = queue[0];
      const key = frameKey(ev, step);
      if (frameCache.has(key)) { queue.shift(); continue; }
      let job = pending.get(key);
      if (!job) {
        job = emptyFrame();
        pending.set(key, job);
        // Partial frames abandoned by cancelled prefetches are bounded too.
        for (const stale of pending.keys()) { if (pending.size <= MAX_PENDING_FRAMES) break; if (stale !== key) pending.delete(stale); }
      }
      while (job.next < nodes && now() < sliceEnd) evaluateNodes(ev, step, job, job.next + CHUNK);
      if (job.next < nodes) break; // out of idle time: continue in the next slice
      pending.delete(key);
      remember(key, job.frame, nodes);
      queue.shift();
    }
    if (queue.length && !cancelled) cancelIdle = scheduleIdle(work);
  };
  cancelIdle = scheduleIdle(work);
  return () => { cancelled = true; cancelIdle(); };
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
