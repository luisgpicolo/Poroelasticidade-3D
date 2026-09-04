/**
 * Reamostragem de séries de sonda (probe) para a grade da chapa espaço-tempo.
 *
 * Entrada: pontos irregulares no tempo (timesteps) e na cota real (positions),
 * como já consumidos pelo probe-chart. Saída: uma grade regular [nz][nt] com
 * os valores normalizados em 0..1 (ou `NaN` onde a origem não é finita — ver
 * `PlateGrid.values`), mais os extremos brutos para rotular a barra de cor e
 * as cotas reais (metros) para rotular o eixo de profundidade.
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
  depths: number[]; // NZ cotas reais (metros), interpoladas de probe.positions, do topo para a base
  values: number[][]; // [NZ][NT]; cada célula é 0..1, ou NaN onde o dado de origem era não-finito
  min: number; // valor bruto correspondente a 0
  max: number; // valor bruto correspondente a 1
}

const COLUMN: Record<PlateField, keyof ProbeTimestep> = {
  displacement: "displacement_z",
  pressure: "pressure",
  vonMises: "von_mises",
};

/**
 * Interpolação linear que contém um contribuinte não-finito na própria
 * célula em vez de deixá-lo contaminar o vizinho de peso zero: em ponto
 * flutuante, `NaN * 0 === NaN`, então `a + (b - a) * t` propagaria NaN para
 * `t === 0` mesmo quando `b` tem peso nulo ali. Só propaga não-finito quando
 * o contribuinte de peso não-nulo é, ele mesmo, não-finito.
 */
const lerp = (a: number, b: number, t: number): number => {
  if (t === 0) return a;
  if (t === 1) return b;
  return a + (b - a) * t;
};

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
 * Devolve `null` quando não há dado suficiente para reamostrar: série vazia,
 * grade degenerada (`nt`/`nz` < 1), ou quando todo o campo pedido é
 * não-finito (nenhum valor bruto sobra para calcular `min`/`max`) — nunca
 * uma grade de zeros, nem uma grade inteira de `NaN` disfarçada de resultado.
 */
export function resampleToPlate(
  probe: ProbeSeries,
  field: PlateField,
  nt: number,
  nz: number,
): PlateGrid | null {
  const steps = probe.timesteps ?? [];
  const positions = probe.positions ?? [];
  if (steps.length === 0 || positions.length === 0) return null;
  if (nt < 1 || nz < 1) return null;

  const col = COLUMN[field];
  const t0 = steps[0].time;
  const t1 = steps[steps.length - 1].time;

  const times: number[] = [];
  // coordenada interna 0..1 (1 = topo, 0 = base), usada só para indexar por
  // fração dentro de positions/campo — não é o que vai para fora em `depths`.
  const frac: number[] = [];
  const depths: number[] = []; // cota real (metros): positions amostrado na mesma coordenada `frac`
  for (let i = 0; i < nt; i++) times.push(lerp(t0, t1, nt === 1 ? 0 : i / (nt - 1)));
  for (let j = 0; j < nz; j++) {
    const f = nz === 1 ? 1 : 1 - j / (nz - 1);
    frac.push(f);
    depths.push(sampleAt(positions, f));
  }

  // primeira passada: valores brutos (preserva NaN/Infinity tal como vieram) + extremos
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
      const va = sampleAt(a[col] as number[], frac[j]);
      const vb = sampleAt(b[col] as number[], frac[j]);
      const v = lerp(va, vb, w);
      if (Number.isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
      row.push(v); // não-finito passa cru; a segunda passada decide a célula final
    }
    raw.push(row);
  }

  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;

  // segunda passada: normaliza. Campo constante vira 0 (nunca NaN). Célula de
  // origem não-finita vira NaN — nunca um número dentro de 0..1 para dado
  // ausente: é o sinal de "sem dado" na fronteira com o consumidor (Task 18
  // desenha célula NaN como vazia, não como cor).
  const span = max - min;
  const values = raw.map((row) =>
    row.map((v) => (Number.isFinite(v) ? (span === 0 ? 0 : (v - min) / span) : NaN)),
  );

  return { times, depths, values, min, max };
}
