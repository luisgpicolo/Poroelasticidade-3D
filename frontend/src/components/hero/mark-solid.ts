/**
 * A marca como SÓLIDO, dentro do palco 3D do herói.
 *
 * Na primeira volta a abertura crescia o `<Mark>` SVG no DOM e o dissolvia por
 * cima do canvas. Lia como duas coisas: um adesivo esmaecendo e um objeto
 * aparecendo por baixo. Aqui a marca deixa de ser desenho e vira **geometria**:
 * o mesmo contorno (`MARK_POINTS`) extrudado pela mesma espessura
 * (`MARK_DEPTH`), na mesma cena, com o mesmo material do campo. A passagem
 * ícone → reservatório passa a ser um único objeto trocando de malha no lugar,
 * sem corte e sem um segundo `<canvas>` (a §7 do DESIGN.md existe para que só
 * haja um contexto WebGL vivo, e o do herói já é o segundo do produto).
 *
 * Núcleo puro e testável: nada de React, nada de WebGL além de
 * `BufferGeometry`/`BufferAttribute` — exatamente a divisão de
 * `volve-geometry.ts`, e os nomes de atributo são os mesmos, porque o material
 * é o mesmo.
 *
 * **Orientação.** `MARK_POINTS` vive em coordenadas de viewBox, com `y` para
 * BAIXO, e foi gerado da mesma máscara `active` de Volve: coluna `i` → `x`,
 * linha `j` → `y` do viewBox. Mapear `y` do viewBox para `z` do mundo devolve a
 * silhueta na MESMA orientação em que a malha real aparece — é isso que faz o
 * ícone e o campo terem o mesmo contorno em cena, e não dois contornos
 * parecidos girados um em relação ao outro.
 */

import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2 } from "three";

import {
  MARK_DEPTH,
  MARK_POINTS,
  MARK_TURBO_RANGE,
} from "@/lib/mark-silhouette";
import { NORMALIZED_SPAN } from "./volve-geometry";

export interface MarkSolidData {
  /** Posições não indexadas — 9 floats por triângulo (sombreamento plano). */
  positions: Float32Array;
  /** Coordenadas baricêntricas — 3 por vértice, para o wireframe do shader. */
  barycentric: Float32Array;
  /** Entrada do Turbo por vértice, na mesma faixa do ícone SVG. */
  depth: Float32Array;
  triangleCount: number;
  bounds: { min: [number, number, number]; max: [number, number, number] };
}

/** Área com sinal do polígono — o sinal diz o sentido do contorno. */
export function signedArea(points: ReadonlyArray<readonly [number, number]>): number {
  let soma = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    soma += x1 * y2 - x2 * y1;
  }
  return soma / 2;
}

/**
 * Constrói o sólido da marca, já centrado na origem e normalizado pela mesma
 * regra de `buildVolveMesh` (maior dimensão horizontal = `NORMALIZED_SPAN`).
 *
 * A normalização compartilhada é o que permite ao ícone e ao campo ocuparem o
 * MESMO lugar e o MESMO tamanho em cena. Sem ela, a fusão entre os dois seria
 * um salto de escala disfarçado de transição.
 */
export function buildMarkSolid(
  points: ReadonlyArray<readonly [number, number]> = MARK_POINTS,
  depth: number = MARK_DEPTH,
): MarkSolidData {
  if (points.length < 3) {
    return {
      positions: new Float32Array(0),
      barycentric: new Float32Array(0),
      depth: new Float32Array(0),
      triangleCount: 0,
      bounds: { min: [0, 0, 0], max: [0, 0, 0] },
    };
  }

  // Contorno anti-horário no plano (x, z). O `triangulateShape` do three exige
  // sentido consistente; com o sentido trocado ele devolve zero triângulos e a
  // marca sairia oca, sem erro nenhum no console.
  const contorno = signedArea(points) < 0 ? [...points].reverse() : [...points];

  const forma = contorno.map(([x, y]) => new Vector2(x, y));
  const faces = ShapeUtils.triangulateShape(forma, []);

  // Faixa em `y` do viewBox — é ela que vira a rampa Turbo, na mesma direção do
  // ícone (raso em cima, profundo embaixo).
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [, v] of contorno) {
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const faixaV = maxV - minV;
  const turboEm = (v: number): number => {
    const t = faixaV > 0 ? (v - minV) / faixaV : 0;
    return MARK_TURBO_RANGE.from + t * (MARK_TURBO_RANGE.to - MARK_TURBO_RANGE.from);
  };

  const meia = depth / 2;
  const posicoes: number[] = [];
  const tintas: number[] = [];

  /** `lado` = +1 topo, −1 base. */
  const empurra = (indice: number, lado: 1 | -1): void => {
    const [x, v] = contorno[indice];
    posicoes.push(x, lado * meia, v);
    tintas.push(turboEm(v));
  };

  for (const [a, b, c] of faces) {
    // Topo: normal para +y.
    empurra(a, 1);
    empurra(c, 1);
    empurra(b, 1);
    // Base: mesma malha invertida, normal para −y.
    empurra(a, -1);
    empurra(b, -1);
    empurra(c, -1);
  }

  // Paredes: um quadrilátero por aresta do contorno, fechando o sólido. São
  // elas que dão as facetas laterais — a leitura de "bloco" que o ícone tem.
  for (let i = 0; i < contorno.length; i += 1) {
    const j = (i + 1) % contorno.length;
    empurra(i, 1);
    empurra(i, -1);
    empurra(j, -1);
    empurra(i, 1);
    empurra(j, -1);
    empurra(j, 1);
  }

  const vertices = tintas.length;

  /* ── Centraliza e normaliza, pela mesma regra do campo ── */

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let v = 0; v < vertices; v += 1) {
    const x = posicoes[v * 3];
    const y = posicoes[v * 3 + 1];
    const z = posicoes[v * 3 + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const vao = Math.max(maxX - minX, maxZ - minZ);
  const escala = vao > 0 ? NORMALIZED_SPAN / vao : 1;

  const out = new Float32Array(vertices * 3);
  const tinta = new Float32Array(vertices);
  const barycentric = new Float32Array(vertices * 3);

  for (let v = 0; v < vertices; v += 1) {
    out[v * 3] = (posicoes[v * 3] - cx) * escala;
    out[v * 3 + 1] = (posicoes[v * 3 + 1] - cy) * escala;
    out[v * 3 + 2] = (posicoes[v * 3 + 2] - cz) * escala;
    tinta[v] = tintas[v];
    barycentric[v * 3 + (v % 3)] = 1;
  }

  return {
    positions: out,
    barycentric,
    depth: tinta,
    triangleCount: vertices / 3,
    bounds: {
      min: [(minX - cx) * escala, (minY - cy) * escala, (minZ - cz) * escala],
      max: [(maxX - cx) * escala, (maxY - cy) * escala, (maxZ - cz) * escala],
    },
  };
}

/**
 * Ponte para o three. Mesmos nomes de atributo de `createVolveGeometry`, porque
 * o material é o mesmo — trocar um nome aqui não quebra a compilação do shader,
 * o atributo apenas chega zerado e a marca sai preta.
 */
export function createMarkSolidGeometry(data: MarkSolidData): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
  geometry.setAttribute("aBarycentric", new BufferAttribute(data.barycentric, 3));
  geometry.setAttribute("aDepth", new BufferAttribute(data.depth, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
