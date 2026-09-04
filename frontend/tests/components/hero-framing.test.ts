import { describe, it, expect } from "vitest";

import volve from "@/lib/reservoir-grids/volve.json";
import { HERO_FIELDS } from "@/components/hero/fields";
import {
  HERO_VOLVE_MESH_OPTIONS,
  buildVolveMesh,
} from "@/components/hero/volve-geometry";
import {
  HERO_CAMERA_DIRECTION,
  HERO_CAMERA_DISTANCE,
  HERO_CAMERA_FOV,
  HERO_CAMERA_POSITION,
  HERO_DESKTOP_ASPECT,
  LEGACY_CAMERA_DISTANCE,
  heroCameraDistanceForAspect,
  heroTargetForAspect,
  projectedBoundsRaw,
  projectedWidthFractionRaw,
  widthFractionOverSpin,
  type FramingCamera,
} from "@/components/hero/framing";

/**
 * O pedido do dono — "o reservatório está pequeno, gostaria que ficasse maior"
 * — vira número aqui.
 *
 * A medida é a **fração da largura útil coberta pela silhueta projetada do
 * campo**: projetam-se todos os vértices da malha real de Volve através de uma
 * câmera de perspectiva idêntica à da cena, e mede-se a extensão horizontal em
 * NDC. Não é caixa envolvente (que superestimaria a silhueta lascada de Volve),
 * é o contorno de verdade.
 *
 * A área útil a 1440×900 não é a tela inteira: o cromo tira `--spine-width`
 * (46 px) de largura e `--telemetry-height` + `--timerail-height` (42 + 26 px)
 * de altura, e o herói renderiza dentro do que sobra. **Essa caixa não muda na
 * abertura**: o cromo some por `opacity`/`transform` e continua ocupando o
 * lugar dele, de propósito — se a caixa encolhesse ao voltar o cromo, o campo
 * daria um salto de tamanho exatamente no meio da transição de entrada.
 */
const UTIL_WIDTH = 1440 - 46;
const UTIL_HEIGHT = 900 - 42 - 26;
const ASPECT = UTIL_WIDTH / UTIL_HEIGHT;

const MESH = buildVolveMesh(volve, { zExaggeration: 1 });

const cameraAt = (
  distance: number,
  aspect = ASPECT,
  target: readonly [number, number, number] = [0, 0, 0],
): FramingCamera => ({
  position: [
    HERO_CAMERA_DIRECTION[0] * distance + target[0],
    HERO_CAMERA_DIRECTION[1] * distance + target[1],
    HERO_CAMERA_DIRECTION[2] * distance + target[2],
  ],
  fov: HERO_CAMERA_FOV,
  aspect,
  target,
});

describe("enquadramento do herói", () => {
  it("controle: a medição responde à distância da câmera", () => {
    // Sem este caso, um medidor quebrado que devolvesse sempre o mesmo número
    // passaria em todos os outros. Dobrar a distância tem de encolher a
    // silhueta em aproximadamente metade (projeção perspectiva).
    const perto = projectedWidthFractionRaw(MESH.positions, cameraAt(2.5));
    const longe = projectedWidthFractionRaw(MESH.positions, cameraAt(5));
    expect(perto).toBeGreaterThan(0);
    expect(longe).toBeGreaterThan(0);
    expect(longe).toBeLessThan(perto);
    expect(perto / longe).toBeGreaterThan(1.7);
  });

  it("controle: malha vazia mede zero, e não `NaN`", () => {
    expect(projectedWidthFractionRaw(new Float32Array(0), cameraAt(3))).toBe(0);
  });

  it("a distância anterior deixava o campo em ~33 % (ângulo inicial) / ~38 % (média do giro)", () => {
    // O "antes" que o relatório cita, medido e não lembrado.
    const antes = projectedWidthFractionRaw(
      MESH.positions,
      cameraAt(LEGACY_CAMERA_DISTANCE),
    );
    expect(antes).toBeGreaterThan(0.3);
    expect(antes).toBeLessThan(0.36);

    const giro = widthFractionOverSpin(MESH.positions, cameraAt(LEGACY_CAMERA_DISTANCE));
    expect(giro.mean).toBeGreaterThan(0.35);
    expect(giro.mean).toBeLessThan(0.42);
  });

  it("a distância nova mantém o campo dominante sem cortar campos mais largos", () => {
    const depois = projectedWidthFractionRaw(
      MESH.positions,
      cameraAt(HERO_CAMERA_DISTANCE),
    );
    expect(depois).toBeGreaterThanOrEqual(0.52);
    expect(depois).toBeLessThanOrEqual(0.62);

    // E a média ao longo do giro também — não adianta acertar só o quadro
    // inicial de um objeto que gira sozinho.
    const giro = widthFractionOverSpin(MESH.positions, cameraAt(HERO_CAMERA_DISTANCE));
    expect(giro.mean).toBeGreaterThanOrEqual(0.52);
    expect(giro.mean).toBeLessThanOrEqual(0.62);
  });

  it("o campo continua dentro da tela ao longo de um giro inteiro", () => {
    // A silhueta de Volve é 2,000 × 1,851: a largura projetada varia com o
    // ângulo. Nenhum ângulo pode transbordar (fração ≥ 1 seria campo cortado).
    const spin = widthFractionOverSpin(MESH.positions, cameraAt(HERO_CAMERA_DISTANCE));
    expect(spin.max).toBeLessThan(0.95);
    expect(spin.min).toBeGreaterThan(0.39);
  });

  it("a posição exportada é a direção antiga na distância nova", () => {
    // O ângulo de ataque não mudou — só a dolly. Se alguém mexer na direção,
    // este caso conta.
    const d = Math.hypot(...HERO_CAMERA_POSITION);
    expect(d).toBeCloseTo(HERO_CAMERA_DISTANCE, 9);
    const razao = HERO_CAMERA_POSITION[1] / HERO_CAMERA_POSITION[0];
    expect(razao).toBeCloseTo(1.8 / 2.6, 9);
    expect(HERO_CAMERA_POSITION[0]).toBeCloseTo(HERO_CAMERA_POSITION[2], 9);
  });

  it("nenhum vértice fica mais longe do centro que a própria câmera", () => {
    // A câmera não tem mais dolly (a roda é da página), então o único jeito de
    // ela entrar no sólido seria alguém mexer na distância. Este caso mantém a
    // margem explícita: 2,75 contra o raio máximo da malha.
    let maxRaio = 0;
    for (let v = 0; v < MESH.positions.length; v += 3) {
      const r = Math.hypot(
        MESH.positions[v],
        MESH.positions[v + 1],
        MESH.positions[v + 2],
      );
      if (r > maxRaio) maxRaio = r;
    }
    expect(maxRaio).toBeLessThan(1.3);
    expect(HERO_CAMERA_DISTANCE).toBeGreaterThan(maxRaio * 1.5);
  });

  it("backs the camera away on a portrait viewport without scaling the mesh", () => {
    const portraitAspect = 504 / 842;
    const distance = heroCameraDistanceForAspect(portraitAspect);
    expect(distance).toBeGreaterThan(HERO_CAMERA_DISTANCE * 1.7);
    expect(heroTargetForAspect(portraitAspect)).toEqual([0, 0.48, 0]);
    const portrait = cameraAt(distance, portraitAspect, heroTargetForAspect(portraitAspect));
    const spin = widthFractionOverSpin(MESH.positions, portrait);
    expect(spin.max).toBeLessThan(0.95);
  });

  it("makes every portrait field about 20-30% larger than the previous clearance", () => {
    const aspect = 504 / 842;
    const target = heroTargetForAspect(aspect);
    const narrowFactor = HERO_DESKTOP_ASPECT / aspect;
    const previousDistance = 2.62 * narrowFactor * 1.35;
    const currentDistance = heroCameraDistanceForAspect(aspect);

    for (const field of HERO_FIELDS) {
      // Tessellation does not change bounds; keep this projection test focused
      // on the visual vertical scale and avoid testing four duplicate samples.
      const mesh = buildVolveMesh(field.grid, {
        zExaggeration: HERO_VOLVE_MESH_OPTIONS.zExaggeration,
      });
      const previous = widthFractionOverSpin(
        mesh.positions,
        cameraAt(previousDistance, aspect, target),
      );
      const current = widthFractionOverSpin(
        mesh.positions,
        cameraAt(currentDistance, aspect, target),
      );
      const apparentIncrease = current.mean / previous.mean;
      expect(apparentIncrease, field.id).toBeGreaterThanOrEqual(1.2);
      expect(apparentIncrease, field.id).toBeLessThanOrEqual(1.3);
    }
  });

  it("keeps every exaggerated field inside desktop and portrait viewports throughout a spin", () => {
    const viewports = [
      { aspect: ASPECT, target: heroTargetForAspect(ASPECT) },
      { aspect: 504 / 842, target: heroTargetForAspect(504 / 842) },
    ];

    const worst = {
      minX: { value: Infinity, context: "" },
      maxX: { value: -Infinity, context: "" },
      minY: { value: Infinity, context: "" },
      maxY: { value: -Infinity, context: "" },
    };
    for (const field of HERO_FIELDS) {
      const mesh = buildVolveMesh(field.grid, {
        zExaggeration: HERO_VOLVE_MESH_OPTIONS.zExaggeration,
      });
      for (const viewport of viewports) {
        const camera = cameraAt(
          heroCameraDistanceForAspect(viewport.aspect),
          viewport.aspect,
          viewport.target,
        );
        for (let sample = 0; sample < 144; sample += 1) {
          const bounds = projectedBoundsRaw(
            mesh.positions,
            camera,
            (sample / 144) * Math.PI * 2,
          );
          expect(bounds, field.id).not.toBeNull();
          const context = `${field.id} @ aspect ${viewport.aspect.toFixed(3)}, sample ${sample}`;
          if (bounds!.minX < worst.minX.value) worst.minX = { value: bounds!.minX, context };
          if (bounds!.maxX > worst.maxX.value) worst.maxX = { value: bounds!.maxX, context };
          if (bounds!.minY < worst.minY.value) worst.minY = { value: bounds!.minY, context };
          if (bounds!.maxY > worst.maxY.value) worst.maxY = { value: bounds!.maxY, context };
        }
      }
    }
    expect(worst.minY.value, worst.minY.context).toBeGreaterThan(-0.98);
    expect(worst.maxY.value, worst.maxY.context).toBeLessThan(0.98);
    expect(worst.minX.value, worst.minX.context).toBeGreaterThan(-0.98);
    expect(worst.maxX.value, worst.maxX.context).toBeLessThan(0.98);
  });

  it("keeps distance and target continuous through a square viewport", () => {
    const below = heroCameraDistanceForAspect(0.999);
    const above = heroCameraDistanceForAspect(1.001);
    expect(Math.abs(below - above)).toBeLessThan(0.02);
    expect(Math.abs(heroTargetForAspect(0.999)[1] - heroTargetForAspect(1.001)[1])).toBeLessThan(0.01);
  });

});
