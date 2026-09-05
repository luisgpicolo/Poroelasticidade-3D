import { describe, it, expect } from "vitest";

import {
  OVERTURE_SCROLL_SPAN,
  PLATFORM_ENTER,
  PLATFORM_EXIT,
  PLATFORM_FIELD_SCALE,
  fieldScale,
  nextOverture,
  overtureProgress,
  smoothstep,
} from "@/components/hero/overture-scroll";
import volve from "@/lib/reservoir-grids/volve.json";
import { buildVolveMesh } from "@/components/hero/volve-geometry";
import {
  HERO_CAMERA_DIRECTION,
  HERO_CAMERA_DISTANCE,
  HERO_CAMERA_FOV,
  projectedWidthFractionRaw,
} from "@/components/hero/framing";

/**
 * A rolagem que "entra de fato na plataforma".
 *
 * Tudo aqui é aritmética pura de propósito: o ouvinte de rolagem em si depende
 * de `requestAnimationFrame` e de `clientHeight`, que em jsdom valem zero — um
 * teste do ouvinte mediria o jsdom, não o comportamento. O que decide o
 * comportamento (limiar, histerese, curva do encolhimento) está isolado em
 * funções, e é isso que estes casos travam.
 */
describe("rolagem da abertura", () => {
  describe("progresso", () => {
    it("vai de 0 a 1 ao longo do percurso", () => {
      const altura = 800;
      const percurso = altura * OVERTURE_SCROLL_SPAN;
      expect(overtureProgress(0, altura)).toBe(0);
      expect(overtureProgress(percurso / 2, altura)).toBeCloseTo(0.5, 9);
      expect(overtureProgress(percurso, altura)).toBe(1);
    });

    it("satura, e não passa de 1 nem fica negativo", () => {
      expect(overtureProgress(99999, 800)).toBe(1);
      // Elástico de fim de curso do macOS entrega `scrollTop` negativo.
      expect(overtureProgress(-120, 800)).toBe(0);
    });

    it("altura zero devolve 0, não `Infinity`", () => {
      // Acontece de verdade: antes do primeiro layout, e em toda a suíte jsdom.
      // Sem a guarda, `scrollTop / 0` = `Infinity`, e a abertura terminaria no
      // quadro 0 — o cromo apareceria antes do primeiro pixel do herói.
      expect(overtureProgress(10, 0)).toBe(0);
      expect(overtureProgress(10, Number.NaN)).toBe(0);
    });
  });

  describe("histerese", () => {
    it("o limiar de saída é MENOR que o de entrada", () => {
      // É a banda morta inteira. Sem ela, parar a rolagem em cima do limiar faz
      // o cromo piscar a cada oscilação de um pixel do trackpad.
      expect(PLATFORM_EXIT).toBeLessThan(PLATFORM_ENTER);
    });

    it("da abertura só se sai passando do limiar de entrada", () => {
      expect(nextOverture("opening", 0)).toBe("opening");
      expect(nextOverture("opening", PLATFORM_ENTER - 0.01)).toBe("opening");
      expect(nextOverture("opening", PLATFORM_ENTER)).toBe("platform");
      expect(nextOverture("opening", 1)).toBe("platform");
    });

    it("para a abertura só se volta caindo abaixo do limiar de saída", () => {
      expect(nextOverture("platform", 1)).toBe("platform");
      expect(nextOverture("platform", PLATFORM_EXIT + 0.01)).toBe("platform");
      expect(nextOverture("platform", PLATFORM_EXIT)).toBe("opening");
      expect(nextOverture("platform", 0)).toBe("opening");
    });

    it("dentro da banda morta o estado NÃO muda, seja qual for", () => {
      // O caso que a histerese existe para resolver, escrito como asserção.
      const meio = (PLATFORM_ENTER + PLATFORM_EXIT) / 2;
      expect(nextOverture("opening", meio)).toBe("opening");
      expect(nextOverture("platform", meio)).toBe("platform");
    });

    it("controle: uma travessia completa vai e volta", () => {
      // Sem este caso, um `nextOverture` que devolvesse sempre o estado de
      // entrada passaria em tudo acima menos em duas linhas.
      let estado = nextOverture("opening", 0);
      expect(estado).toBe("opening");
      estado = nextOverture(estado, 0.9);
      expect(estado).toBe("platform");
      estado = nextOverture(estado, 0.3);
      expect(estado).toBe("platform"); // banda morta
      estado = nextOverture(estado, 0.1);
      expect(estado).toBe("opening");
    });
  });

  describe("encolhimento do campo", () => {
    it("a curva é suave nas duas pontas", () => {
      expect(smoothstep(0)).toBe(0);
      expect(smoothstep(1)).toBe(1);
      expect(smoothstep(0.5)).toBeCloseTo(0.5, 9);
      // Derivada nula em 0 e em 1 — é o que faz a transição não "arrancar".
      const eps = 1e-4;
      expect(smoothstep(eps) / eps).toBeLessThan(0.01);
      expect((1 - smoothstep(1 - eps)) / eps).toBeLessThan(0.01);
    });

    it("vai de 1 (abertura) a `PLATFORM_FIELD_SCALE` (plataforma), monotônico", () => {
      expect(fieldScale(0)).toBe(1);
      expect(fieldScale(1)).toBeCloseTo(PLATFORM_FIELD_SCALE, 9);
      let anterior = Infinity;
      for (let i = 0; i <= 20; i += 1) {
        const s = fieldScale(i / 20);
        expect(s).toBeLessThanOrEqual(anterior + 1e-12);
        anterior = s;
      }
    });

    it("no fim da rolagem o campo volta ao tamanho que ele tinha antes desta rodada", () => {
      // O destino que o dono descreveu é "a página que hoje é o Hero". Então o
      // encolhimento não é um número escolhido no olho: ele tem de aterrissar
      // na fração que o herói media ANTES da câmera se aproximar.
      const mesh = buildVolveMesh(volve, { zExaggeration: 1 });
      const aspect = (1440 - 46) / (900 - 42 - 26);
      const camera = {
        position: [
          HERO_CAMERA_DIRECTION[0] * HERO_CAMERA_DISTANCE,
          HERO_CAMERA_DIRECTION[1] * HERO_CAMERA_DISTANCE,
          HERO_CAMERA_DIRECTION[2] * HERO_CAMERA_DISTANCE,
        ] as [number, number, number],
        fov: HERO_CAMERA_FOV,
        aspect,
      };

      const abertura = projectedWidthFractionRaw(mesh.positions, camera);
      // Escalar o grupo é, para a projeção, escalar as posições: o mesmo fator
      // multiplica numerador e denominador da divisão por profundidade só
      // quando o objeto está no centro, então aqui a conta é feita de verdade,
      // com as posições escaladas.
      const encolhida = mesh.positions.map((v) => v * fieldScale(1));
      const plataforma = projectedWidthFractionRaw(encolhida, camera);

      expect(plataforma).toBeLessThan(abertura);
      // A medição anterior à rodada: 30 % no ângulo inicial (elevação positiva para cima).
      expect(plataforma).toBeGreaterThan(0.29);
      expect(plataforma).toBeLessThan(0.42);
    });
  });
});
