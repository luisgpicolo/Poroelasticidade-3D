import { FPS } from "./theme";
/** Início e duração de cada cena, em quadros. Fonte única para Root, áudio e legendas. */
const s = (sec: number) => Math.round(sec * FPS);
export const SCENES = {
  s1Hook: { from: s(0), dur: s(7) },
  // Revisão de 22/09 (crítico): S8 passou de 5,0 s para 7,0 s para a cartela final ficar
  // parada >= 3 s (BRIEF §Roteiro). Os 2,0 s vieram de S2 (-0,5), S3b (-0,5), S5 (-0,5) e S7 (-0,5).
  s2Title: { from: s(7), dur: s(4.5) },
  s3Platform: { from: s(11.5), dur: s(21.5) },
  s4Physics: { from: s(33), dur: s(11) },
  s5Data: { from: s(44), dur: s(6.5) },
  s6Models: { from: s(50.5), dur: s(10) },
  s7Eng: { from: s(60.5), dur: s(4.5) },
  s8Close: { from: s(65), dur: s(7) },
} as const;
export type SceneKey = keyof typeof SCENES;
/** Cortes de impacto (quadro absoluto) — o áudio usa para sub-pulsos. */
export const IMPACT_FRAMES: number[] = Object.values(SCENES)
  .map((x) => x.from)
  .slice(1);
