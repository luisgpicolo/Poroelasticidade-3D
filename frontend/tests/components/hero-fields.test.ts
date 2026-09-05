import { describe, it, expect } from "vitest";

import {
  DEFAULT_HERO_FIELD,
  HERO_FIELDS,
  heroField,
} from "@/components/hero/fields";
import { buildVolveMesh } from "@/components/hero/volve-geometry";
import {
  ACTIVE_CELLS_LABEL,
  activeCellPercent,
  buildReadouts,
  ptBR,
} from "@/components/hero/readouts";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import {
  HERO_CAMERA_DIRECTION,
  HERO_CAMERA_DISTANCE,
  HERO_CAMERA_FOV,
  projectedWidthFractionRaw,
} from "@/components/hero/framing";

/**
 * Os cinco campos selecionáveis da abertura.
 *
 * O que estes casos protegem, em uma frase: **nada de geometria inventada em
 * cena, e nenhum número que sobreviva à troca de campo.** As duas coisas
 * falhariam em silêncio — um domo procedural gira igualzinho a um campo real, e
 * uma leitura esquecida em `volve.json` continua parecendo medição.
 */
describe("campos da abertura", () => {
  it("são nove, e só os que têm malha real", () => {
    expect(HERO_FIELDS).toHaveLength(9);

    const comHeightmap = new Set(
      RESERVOIR_EXAMPLES.filter((e) => "heightmap" in e.structure).map((e) => e.id),
    );
    // Controle: se a base mudar e nenhum exemplo tiver `heightmap`, o teste
    // abaixo passaria por vacuidade.
    expect(comHeightmap.size).toBe(9);
    expect(new Set(HERO_FIELDS.map(f => f.id))).toEqual(comHeightmap);

    for (const campo of HERO_FIELDS) {
      expect(comHeightmap.has(campo.id)).toBe(true);
    }
  });

  it("nenhum preset paramétrico entrou", () => {
    // Nomeados de propósito: são os que o `reservoirs-database` gera por
    // fórmula. Mostrar um domo procedural com leituras em mono tabular ao lado
    // seria exibir geometria inventada com a tipografia de medição.
    const parametricos = ["ekofisk", "lula-tupi", "ghawar-arab-d", "prudhoe-bay", "forties"];
    const ids = HERO_FIELDS.map((f) => f.id) as string[];
    for (const p of parametricos) expect(ids).not.toContain(p);
  });

  it("o campo padrão existe, e `heroField` nunca devolve `undefined`", () => {
    expect(heroField(DEFAULT_HERO_FIELD).id).toBe(DEFAULT_HERO_FIELD);
    // @ts-expect-error — id inválido de propósito: o herói não pode quebrar
    // se algum dia a seleção vier de fora (URL, localStorage).
    expect(heroField("campo-que-nao-existe").id).toBe(HERO_FIELDS[0].id);
  });

  it("cada campo gera malha real, fechada e não vazia", () => {
    for (const campo of HERO_FIELDS) {
      const mesh = buildVolveMesh(campo.grid, { zExaggeration: 1 });
      expect(mesh.triangleCount, campo.id).toBeGreaterThan(500);
      expect(mesh.activeCells, campo.id).toBeGreaterThan(0);
      expect(mesh.activeCells, campo.id).toBeLessThanOrEqual(mesh.totalCells);
      // Não indexada, 9 floats por triângulo — é disso que o realce depende
      // para ter normal por face.
      expect(mesh.positions.length, campo.id).toBe(mesh.triangleCount * 9);

      // Varredura agregada, e não um `expect` por float: os cinco campos somam
      // mais de meio milhão de coordenadas, e um `expect` por valor levava o
      // caso a estourar os 5 s do vitest quando a suíte roda inteira (isolado
      // passava em 2,5 s — o tipo de teste que só quebra em CI).
      let naoFinitos = 0;
      for (const v of mesh.positions) if (!Number.isFinite(v)) naoFinitos += 1;
      expect(naoFinitos, campo.id).toBe(0);
    }
  });

  it("cada campo cabe no mesmo enquadramento, sem transbordar nem sumir", () => {
    // A câmera é uma só para os cinco. Se um campo projetasse muito diferente,
    // trocar de campo pareceria um defeito de zoom.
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

    for (const campo of HERO_FIELDS) {
      const mesh = buildVolveMesh(campo.grid, { zExaggeration: 1 });
      const fracao = projectedWidthFractionRaw(mesh.positions, camera);
      // Gassum has an elongated source mask; retain its physical aspect ratio.
      expect(fracao, campo.id).toBeGreaterThan(campo.id === "gassum-atlas" ? 0.23 : 0.35);
      expect(fracao, campo.id).toBeLessThan(0.95);

      // E a câmera continua fora do sólido para todos eles. Sem dolly (a roda
      // é da página), a distância é fixa — então esta é a única margem que
      // existe, e ela precisa valer para os cinco campos, não só para Volve.
      let maxRaio = 0;
      for (let v = 0; v < mesh.positions.length; v += 3) {
        const r = Math.hypot(
          mesh.positions[v],
          mesh.positions[v + 1],
          mesh.positions[v + 2],
        );
        if (r > maxRaio) maxRaio = r;
      }
      expect(maxRaio, campo.id).toBeLessThan(HERO_CAMERA_DISTANCE);
    }
  });

  it("trocar de campo troca TODAS as quatro leituras", () => {
    // A regressão que este caso pega: alguém deixa `buildReadouts(volve)` numa
    // constante de módulo e a tela passa a exibir os números de Volve sob a
    // malha de Groningen — com a mesma tipografia de instrumento.
    const porCampo = HERO_FIELDS.map((f) => buildReadouts(f.grid));

    for (let i = 0; i < porCampo.length; i += 1) {
      for (let j = i + 1; j < porCampo.length; j += 1) {
        for (let k = 0; k < porCampo[i].length; k += 1) {
          expect(
            porCampo[i][k].value,
            `${HERO_FIELDS[i].id} vs ${HERO_FIELDS[j].id} — ${porCampo[i][k].label}`,
          ).not.toBe(porCampo[j][k].value);
        }
      }
    }
  });

  it("as leituras de cada campo saem da máscara dele, não do `active_fraction`", () => {
    let divergencias = 0;
    for (const campo of HERO_FIELDS) {
      const linha = buildReadouts(campo.grid).find(
        (r) => r.label === ACTIVE_CELLS_LABEL,
      );
      expect(linha, campo.id).toBeDefined();
      // O invariante: o número exibido é a varredura da máscara que virou
      // geometria, célula por célula.
      expect(linha?.value, campo.id).toBe(ptBR(activeCellPercent(campo.grid), 1));

      const doJson = ptBR(campo.grid.active_fraction * 100, 1);
      if (linha?.value !== doJson) divergencias += 1;
    }

    // Controle: se as duas fontes coincidissem em TODOS os campos, o caso
    // acima passaria mesmo com a implementação lendo o campo errado do JSON.
    // Coincidem em Groningen (59,9 % nas duas), divergem nos outros quatro —
    // em Volve por quase 4 pontos percentuais.
    expect(divergencias).toBeGreaterThanOrEqual(4);
  });

  it("nome, crédito, licença e fonte vêm do mesmo objeto que gerou a malha", () => {
    for (const campo of HERO_FIELDS) {
      expect(campo.name, campo.id).toBe(campo.grid.name);
      expect(campo.grid.credit.length, campo.id).toBeGreaterThan(10);
      expect(campo.grid.source_url, campo.id).toMatch(/^https?:\/\//);
      expect(campo.grid.license.length, campo.id).toBeGreaterThan(3);
    }
    // E os créditos são de fato diferentes entre campos — atribuição errada é
    // problema de licença, não de texto desatualizado.
    const creditos = new Set(HERO_FIELDS.map((f) => f.grid.credit));
    // The four Atlas formations share their publisher and licence.
    expect(creditos.size).toBe(6);
  });
});
