import type { ProbeSeries, ProbeTimestep } from "./resample";

export const PROBE_FIELDS = [
  { key: "displacement_z", label: "Displacement Z", unit: "m" },
  { key: "pressure", label: "Pore pressure", unit: "Pa" },
  { key: "von_mises", label: "Von Mises", unit: "Pa" },
] as const;
export type ProbeField = (typeof PROBE_FIELDS)[number]["key"];
export const finiteValue = (value: number | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** Match physical time, since mesh frames and probe samples can have different counts. */
export function nearestProbeStep(probe: ProbeSeries, time: number) {
  let best = 0,
    distance = Infinity;
  probe.timesteps.forEach((t, i) => {
    const d = Math.abs(t.time - time);
    if (d < distance) {
      best = i;
      distance = d;
    }
  });
  return best;
}

function statistics(values: number[] | undefined) {
  const valid = (values ?? []).filter(Number.isFinite);
  if (!valid.length) return { min: null, max: null, mean: null };
  return {
    min: Math.min(...valid),
    max: Math.max(...valid),
    mean: valid.reduce((a, b) => a + b, 0) / valid.length,
  };
}

/** Sample statistics, not volume averages. Gaps remain null, including in derivatives. */
export function probeHistory(probe: ProbeSeries, field: ProbeField) {
  return probe.timesteps.map((step, i) => {
    const previous: ProbeTimestep | undefined = probe.timesteps[i - 1];
    const dt = previous ? step.time - previous.time : 0;
    let sum = 0,
      count = 0;
    if (dt > 0)
      step[field]?.forEach((value, j) => {
        const before = previous?.[field]?.[j];
        if (
          Number.isFinite(value) &&
          typeof before === "number" &&
          Number.isFinite(before)
        ) {
          sum += ((value - before) / dt) ** 2;
          count++;
        }
      });
    return {
      time: step.time,
      ...statistics(step[field]),
      rate: count ? Math.sqrt(sum / count) : null,
    };
  });
}

export function probeCsv(probe: ProbeSeries) {
  const cell = (v: number | undefined) => finiteValue(v) ?? "";
  return [
    "time_s,z_m,displacement_z_m,pressure_Pa,von_mises_Pa",
    ...probe.timesteps.flatMap((t) =>
      probe.positions.map((z, i) =>
        [
          cell(t.time),
          cell(z),
          cell(t.displacement_z?.[i]),
          cell(t.pressure?.[i]),
          cell(t.von_mises?.[i]),
        ].join(","),
      ),
    ),
  ].join("\n");
}
