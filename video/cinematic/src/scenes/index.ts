/**
 * Registro de cenas. Cada pasta src/scenes/<nome>/index.tsx exporta { Scene16x9, Scene1x1 }.
 * Enquanto uma cena não existe, o Placeholder mantém o filme renderizável.
 */
import React from "react";
import type { SceneKey } from "../timeline";
import { Placeholder } from "./Placeholder";
import * as s1 from "./s1-hook";
import * as s2 from "./s2-title";
import * as s3 from "./s3-platform";
import * as s4 from "./s4-physics";
import * as s5 from "./s5-data";
import * as s6 from "./s6-models";
import * as s7 from "./s7-eng";
import * as s8 from "./s8-close";

export type SceneModule = { Scene16x9: React.FC; Scene1x1: React.FC };

const ph = (label: string): SceneModule => {
  const P: React.FC = () => React.createElement(Placeholder, { label });
  return { Scene16x9: P, Scene1x1: P };
};
const pick = (m: unknown, label: string): SceneModule => {
  const mod = m as Partial<SceneModule>;
  return mod.Scene16x9 && mod.Scene1x1 ? (mod as SceneModule) : ph(label);
};

export const scenes: Record<SceneKey, SceneModule> = {
  s1Hook: pick(s1, "S1 Gancho"),
  s2Title: pick(s2, "S2 Título"),
  s3Platform: pick(s3, "S3 Plataforma"),
  s4Physics: pick(s4, "S4 Física"),
  s5Data: pick(s5, "S5 Dados"),
  s6Models: pick(s6, "S6 Modelos"),
  s7Eng: pick(s7, "S7 Engenharia"),
  s8Close: pick(s8, "S8 Fecho"),
};
