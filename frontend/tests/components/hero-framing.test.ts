import { describe, it, expect } from "vitest";

import volve from "@/lib/reservoir-grids/volve.json";
import { buildVolveMesh } from "@/components/hero/volve-geometry";
import {
  HERO_CAMERA_DIRECTION,
  HERO_CAMERA_DISTANCE,
  HERO_CAMERA_FOV,
  HERO_CAMERA_POSITION,
  HERO_MAX_DISTANCE,
  HERO_MIN_DISTANCE,
  LEGACY_CAMERA_DISTANCE,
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

const cameraAt = (distance: number): FramingCamera => ({
  position: [
    HERO_CAMERA_DIRECTION[0] * distance,
    HERO_CAMERA_DIRECTION[1] * distance,
    HERO_CAMERA_DIRECTION[2] * distance,
  ],
  fov: HERO_CAMERA_FOV,
  aspect: ASPECT,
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

  it("a distância nova põe o campo na faixa pedida (55-65 %)", () => {
    const depois = projectedWidthFractionRaw(
      MESH.positions,
      cameraAt(HERO_CAMERA_DISTANCE),
    );
    expect(depois).toBeGreaterThanOrEqual(0.55);
    expect(depois).toBeLessThanOrEqual(0.65);

    // E a média ao longo do giro também — não adianta acertar só o quadro
    // inicial de um objeto que gira sozinho.
    const giro = widthFractionOverSpin(MESH.positions, cameraAt(HERO_CAMERA_DISTANCE));
    expect(giro.mean).toBeGreaterThanOrEqual(0.55);
    expect(giro.mean).toBeLessThanOrEqual(0.65);
  });

  it("o campo continua dentro da tela ao longo de um giro inteiro", () => {
    // A silhueta de Volve é 2,000 × 1,851: a largura projetada varia com o
    // ângulo. Nenhum ângulo pode transbordar (fração ≥ 1 seria campo cortado).
    const spin = widthFractionOverSpin(MESH.positions, cameraAt(HERO_CAMERA_DISTANCE));
    expect(spin.max).toBeLessThan(0.95);
    expect(spin.min).toBeGreaterThan(0.4);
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

  it("os limites de zoom cercam a distância inicial e não entram na malha", () => {
    expect(HERO_MIN_DISTANCE).toBeLessThan(HERO_CAMERA_DISTANCE);
    expect(HERO_MAX_DISTANCE).toBeGreaterThan(HERO_CAMERA_DISTANCE);

    // Nenhum vértice pode ficar mais longe do centro que `HERO_MIN_DISTANCE`,
    // senão a dolly mínima enfia a câmera dentro do sólido.
    let maxRaio = 0;
    for (let v = 0; v < MESH.positions.length; v += 3) {
      const r = Math.hypot(
        MESH.positions[v],
        MESH.positions[v + 1],
        MESH.positions[v + 2],
      );
      if (r > maxRaio) maxRaio = r;
    }
    expect(maxRaio).toBeLessThan(HERO_MIN_DISTANCE);

    // E na distância máxima o campo ainda é legível (não some).
    const longe = projectedWidthFractionRaw(MESH.positions, cameraAt(HERO_MAX_DISTANCE));
    expect(longe).toBeGreaterThan(0.2);
  });
});
