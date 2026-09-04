/**
 * Reamostragem de séries de sonda (probe) para a grade da chapa espaço-tempo.
 *
 * Entrada: pontos irregulares no tempo (timesteps) e na cota (positions),
 * como já consumidos pelo probe-chart. Saída: uma grade regular [nz][nt]
 * normalizada em 0..1, mais os extremos brutos para rotular a barra de cor.
 *
 * Sem dado suficiente para reamostrar, devolve `null` — nunca uma grade de
 * zeros disfarçada de resultado real.
 */

/** Formato que o probe-chart já consumia — não inventar outro. */
export interface ProbeTimestep {
  time: number;
  step: number;
  displacement_z: number[];
  pressure: number[];
  von_mises: number[];
}

export interface ProbeSeries {
  positions: number[];
  timesteps: ProbeTimestep[];
}

export type PlateField = "displacement" | "pressure" | "vonMises";

export interface PlateGrid {
  times: number[]; // NT valores
  depths: number[]; // NZ valores, do topo para a base
  values: number[][]; // [NZ][NT], já normalizado em 0..1
  min: number; // valor bruto correspondente a 0
  max: number; // valor bruto correspondente a 1
}

const COLUMN: Record<PlateField, keyof ProbeTimestep> = {
  displacement: "displacement_z",
  pressure: "pressure",
  vonMises: "von_mises",
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Amostra linear num vetor indexado por posição fracionária (0..1 do topo à base). */
function sampleAt(row: number[], f: number): number {
  if (row.length === 0) return 0;
  if (row.length === 1) return row[0];
  const x = Math.min(row.length - 1, Math.max(0, f * (row.length - 1)));
  const i = Math.floor(x);
  const j = Math.min(row.length - 1, i + 1);
  return lerp(row[i], row[j], x - i);
}

/**
 * Reamostra a série de uma sonda para a grade `nt` × `nz` da chapa
 * espaço-tempo, interpolando bilinearmente sobre `positions` × `timesteps`.
 *
 * Devolve `null` quando não há dado (série vazia ou grade degenerada) —
 * o painel usa isso para mostrar o estado honesto de vazio, nunca zeros.
 */
export function resampleToPlate(
  probe: ProbeSeries,
  field: PlateField,
  nt: number,
  nz: number,
): PlateGrid | null {
  const steps = probe.timesteps ?? [];
  if (steps.length === 0 || (probe.positions ?? []).length === 0) return null;
  if (nt < 1 || nz < 1) return null;

  const col = COLUMN[field];
  const t0 = steps[0].time;
  const t1 = steps[steps.length - 1].time;

  const times: number[] = [];
  const depths: number[] = [];
  for (let i = 0; i < nt; i++) times.push(lerp(t0, t1, nt === 1 ? 0 : i / (nt - 1)));
  for (let j = 0; j < nz; j++) depths.push(nz === 1 ? 1 : 1 - j / (nz - 1));

  // primeira passada: valores brutos + extremos
  const raw: number[][] = [];
  let min = Infinity;
  let max = -Infinity;

  for (let j = 0; j < nz; j++) {
    const row: number[] = [];
    for (let i = 0; i < nt; i++) {
      const ft = nt === 1 ? 0 : (i / (nt - 1)) * (steps.length - 1);
      const a = steps[Math.floor(ft)];
      const b = steps[Math.min(steps.length - 1, Math.floor(ft) + 1)];
      const w = ft - Math.floor(ft);
      const va = sampleAt(a[col] as number[], depths[j]);
      const vb = sampleAt(b[col] as number[], depths[j]);
      const v = lerp(va, vb, w);
      if (Number.isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
      row.push(Number.isFinite(v) ? v : 0);
    }
    raw.push(row);
  }

  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;

  // segunda passada: normaliza; campo constante vira 0, nunca NaN
  const span = max - min;
  const values = raw.map((row) => row.map((v) => (span === 0 ? 0 : (v - min) / span)));

  return { times, depths, values, min, max };
}
