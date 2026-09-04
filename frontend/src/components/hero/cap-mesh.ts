/**
 * Malha da tampa da marca — a grade que substituiu o leque.
 *
 * ## Por que isto existe
 *
 * `ShapeUtils.triangulateShape` (ear clipping) devolvia 19 triângulos para os
 * 21 vértices do contorno, com qualidade `R/2r` de mediana 3,20, p90 10,34 e
 * máximo 11,38 — e razão entre o maior e o menor lado chegando a 16,13. Sete de
 * dezenove acima de `R/2r` = 4. Na tela isso aparece como vincos longos
 * atravessando a face de topo do sólido da marca.
 *
 * **Não é defeito estético.** A etapa (c) da abertura existe para o dono ler
 * *a mesma malha ganhando volume*: a marca funde no campo. O campo é uma grade
 * regular e miúda (931 células ativas em Volve, cada uma com topo, base e
 * paredes). Se a marca é um leque de triângulos compridos, as duas malhas não
 * se parecem e a fusão não entrega a frase que a justifica.
 *
 * ## Como
 *
 * Delaunay sobre um conjunto de pontos escolhido, e não refino do leque:
 *
 * 1. **Contorno densificado** — cada aresta do polígono é quebrada em pedaços
 *    de no máximo `spacing`. Os 21 vértices originais continuam todos lá (é o
 *    que garante que a silhueta em cena seja a silhueta da marca, não uma
 *    aproximação).
 * 2. **Interior em rede triangular** — passo `spacing`, linhas alternadas
 *    deslocadas de meio passo. A rede triangular, e não a quadrada, porque a
 *    triangulação de Delaunay de uma rede triangular é quase equilátera; a de
 *    uma rede quadrada é feita de triângulos retângulos isósceles, que já
 *    partem de `R/2r` = 1,207.
 * 3. **Rejeição de proximidade** — ponto interior a menos de `clearance ×
 *    spacing` da borda é descartado. É o passo que impede a lasca clássica:
 *    um ponto de rede a um décimo de passo da borda produz um triângulo com um
 *    ângulo de poucos graus, e Delaunay não tem como evitá-lo — ele é ótimo
 *    *para o conjunto de pontos dado*, então a qualidade se resolve escolhendo
 *    os pontos, não a topologia.
 * 4. **Delaunay incremental** (Bowyer–Watson) sobre o conjunto inteiro, e
 *    descarte dos triângulos cujo baricentro cai fora do polígono. Como o
 *    contorno está densificado no mesmo passo da rede, as arestas dele
 *    aparecem naturalmente na triangulação — não é preciso forçá-las.
 *
 * Módulo puro: nenhuma dependência, nem do three. Roda em Node.
 */

export type Point = readonly [number, number];
export type Triangle = readonly [number, number, number];

export interface CapMesh {
  /** Pontos da malha. Os primeiros são o contorno densificado, em ordem. */
  points: Point[];
  /** Triângulos por índice, sempre no sentido anti-horário. */
  triangles: Triangle[];
  /**
   * Quantos dos primeiros `points` são do contorno.
   *
   * Quem levanta as paredes do sólido PRECISA deste número: as paredes têm de
   * subir do contorno **densificado**, não dos 21 vértices originais. Usar os
   * originais deixaria um vértice de parede no meio de uma aresta de tampa —
   * um nó pendurado, que numa malha não indexada com sombreamento plano vira
   * uma fresta de um pixel entre a tampa e a lateral.
   */
  boundaryCount: number;
}

export interface CapMeshOptions {
  /** Passo da rede, nas unidades do polígono. */
  spacing?: number;
  /** Folga mínima até a borda, em múltiplos de `spacing`. */
  clearance?: number;
}

/**
 * Passo padrão, em unidades de viewBox.
 *
 * 1,05 sobre uma silhueta de 21 × 14,18 dá ~230 triângulos por tampa: da ordem
 * de 1 % do que o campo já põe em cena, e só durante a abertura. Foi escolhido
 * medindo — ver `hero-cap-mesh.test.ts`, que trava a qualidade resultante.
 */
export const CAP_SPACING = 1.05;

/**
 * Folga mínima até a borda, em múltiplos do passo.
 *
 * 0,62 é o menor valor que ainda mantém `R/2r` máximo abaixo de 4 no contorno
 * real da marca. Abaixo disso reaparecem lascas junto aos degraus estreitos da
 * silhueta (há degraus de 0,52 de largura); acima, a faixa sem pontos junto à
 * borda fica larga e os triângulos de borda alongam.
 */
export const CAP_CLEARANCE = 0.62;

/* ═══════════════════════════════════════════════════════════════════════════
   Geometria de apoio
   ═══════════════════════════════════════════════════════════════════════════ */

/** Área com sinal do polígono — o sinal diz o sentido do contorno. */
export function signedArea(points: ReadonlyArray<Point>): number {
  let soma = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    soma += x1 * y2 - x2 * y1;
  }
  return soma / 2;
}

/** Ponto dentro do polígono, por lançamento de raio. */
export function pointInPolygon(x: number, y: number, poly: ReadonlyArray<Point>): boolean {
  let dentro = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const cruza = yi > y !== yj > y;
    if (cruza && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

/** Distância de um ponto ao contorno (à poligonal, não ao interior). */
export function distanceToBoundary(
  x: number,
  y: number,
  poly: ReadonlyArray<Point>,
): number {
  let menor = Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const dx = bx - ax;
    const dy = by - ay;
    const comprimento2 = dx * dx + dy * dy;
    let t = comprimento2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / comprimento2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + t * dx;
    const py = ay + t * dy;
    const d = Math.hypot(x - px, y - py);
    if (d < menor) menor = d;
  }
  return menor;
}

/**
 * Qualidade de um triângulo: razão entre o raio circunscrito e o dobro do
 * inscrito. 1 é equilátero; quanto maior, mais degenerado. É a medida que a
 * re-revisão usou, então é a que o teste compara.
 */
export function radiusRatio(a: Point, b: Point, c: Point): number {
  const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
  const ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const s = (ab + bc + ca) / 2;
  const area = Math.abs(
    (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]),
  ) / 2;
  if (area <= 0) return Infinity;
  const R = (ab * bc * ca) / (4 * area);
  const r = area / s;
  return R / (2 * r);
}

/** Razão entre o maior e o menor lado. */
export function aspectRatio(a: Point, b: Point, c: Point): number {
  const lados = [
    Math.hypot(b[0] - a[0], b[1] - a[1]),
    Math.hypot(c[0] - b[0], c[1] - b[1]),
    Math.hypot(a[0] - c[0], a[1] - c[1]),
  ];
  const menor = Math.min(...lados);
  return menor > 0 ? Math.max(...lados) / menor : Infinity;
}

/* ═══════════════════════════════════════════════════════════════════════════
   Delaunay incremental (Bowyer–Watson)
   ═══════════════════════════════════════════════════════════════════════════ */

/** O ponto `p` está DENTRO do circuncírculo de `a,b,c`? (a,b,c anti-horário) */
function noCircuncirculo(a: Point, b: Point, c: Point, p: Point): boolean {
  const ax = a[0] - p[0];
  const ay = a[1] - p[1];
  const bx = b[0] - p[0];
  const by = b[1] - p[1];
  const cx = c[0] - p[0];
  const cy = c[1] - p[1];
  const det =
    (ax * ax + ay * ay) * (bx * cy - by * cx) -
    (bx * bx + by * by) * (ax * cy - ay * cx) +
    (cx * cx + cy * cy) * (ax * by - ay * bx);
  return det > 0;
}

const orientado = (a: Point, b: Point, c: Point): boolean =>
  (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]) > 0;

/**
 * Triangulação de Delaunay de um conjunto de pontos.
 *
 * Implementação direta, O(n²) no pior caso — com as ~250 posições desta marca
 * ela roda em menos de um milissegundo, e trocá-la por uma estrutura espacial
 * seria otimizar sem medir.
 */
export function delaunay(points: ReadonlyArray<Point>): Triangle[] {
  const n = points.length;
  if (n < 3) return [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const dx = maxX - minX || 1;
  const dy = maxY - minY || 1;
  const folga = Math.max(dx, dy) * 20;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  // Super-triângulo: os três últimos índices, removidos no fim.
  const todos: Point[] = [
    ...points,
    [cx - folga, cy - folga],
    [cx + folga, cy - folga],
    [cx, cy + folga],
  ];
  const s0 = n;
  const s1 = n + 1;
  const s2 = n + 2;

  let triangulos: Array<[number, number, number]> = [[s0, s1, s2]];

  for (let i = 0; i < n; i += 1) {
    const p = todos[i];
    const ruins: Array<[number, number, number]> = [];
    const restantes: Array<[number, number, number]> = [];

    for (const t of triangulos) {
      const [ia, ib, ic] = t;
      const a = todos[ia];
      const b = todos[ib];
      const c = todos[ic];
      // O super-triângulo nasce anti-horário e Bowyer–Watson preserva o
      // sentido; a verificação explícita evita depender disso.
      const [x, y, z] = orientado(a, b, c) ? [a, b, c] : [a, c, b];
      if (noCircuncirculo(x, y, z, p)) ruins.push(t);
      else restantes.push(t);
    }

    // Fronteira da cavidade: arestas que aparecem uma vez só.
    const contagem = new Map<string, [number, number]>();
    for (const [ia, ib, ic] of ruins) {
      for (const [u, v] of [
        [ia, ib],
        [ib, ic],
        [ic, ia],
      ] as Array<[number, number]>) {
        const chave = u < v ? `${u}_${v}` : `${v}_${u}`;
        if (contagem.has(chave)) contagem.delete(chave);
        else contagem.set(chave, [u, v]);
      }
    }

    triangulos = restantes;
    for (const [u, v] of contagem.values()) {
      const a = todos[u];
      const b = todos[v];
      triangulos.push(orientado(a, b, p) ? [u, v, i] : [v, u, i]);
    }
  }

  return triangulos.filter(([a, b, c]) => a < n && b < n && c < n);
}

/* ═══════════════════════════════════════════════════════════════════════════
   A malha da tampa
   ═══════════════════════════════════════════════════════════════════════════ */

/** Quebra cada aresta do contorno em pedaços de no máximo `spacing`. */
export function densifyContour(
  poly: ReadonlyArray<Point>,
  spacing: number,
): Point[] {
  const saida: Point[] = [];
  for (let i = 0; i < poly.length; i += 1) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    saida.push([ax, ay]);
    const comprimento = Math.hypot(bx - ax, by - ay);
    const partes = Math.max(1, Math.ceil(comprimento / spacing));
    for (let k = 1; k < partes; k += 1) {
      const t = k / partes;
      saida.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
    }
  }
  return saida;
}

/**
 * Malha da tampa: grade regular recortada pelo contorno.
 *
 * O contorno entra ANTI-HORÁRIO (o chamador normaliza o sentido); os
 * triângulos saem todos anti-horários.
 */
export function buildCapMesh(
  contour: ReadonlyArray<Point>,
  opts: CapMeshOptions = {},
): CapMesh {
  const spacing = opts.spacing ?? CAP_SPACING;
  const clearance = (opts.clearance ?? CAP_CLEARANCE) * spacing;
  if (contour.length < 3) return { points: [], triangles: [], boundaryCount: 0 };

  const contornoDenso = densifyContour(contour, spacing);
  const pontos: Point[] = [...contornoDenso];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of contour) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  // Rede triangular: linhas alternadas deslocadas de meio passo, altura de
  // linha `spacing × √3/2`. É o que dá triângulos quase equiláteros.
  const alturaLinha = (spacing * Math.sqrt(3)) / 2;
  const linhas = Math.ceil((maxY - minY) / alturaLinha);
  for (let j = 0; j <= linhas; j += 1) {
    const y = minY + j * alturaLinha;
    const deslocamento = j % 2 === 0 ? 0 : spacing / 2;
    for (let x = minX + deslocamento; x <= maxX; x += spacing) {
      if (!pointInPolygon(x, y, contour)) continue;
      if (distanceToBoundary(x, y, contour) < clearance) continue;
      pontos.push([x, y]);
    }
  }

  const triangulos = delaunay(pontos).filter(([ia, ib, ic]) => {
    const a = pontos[ia];
    const b = pontos[ib];
    const c = pontos[ic];
    const bx = (a[0] + b[0] + c[0]) / 3;
    const by = (a[1] + b[1] + c[1]) / 3;
    return pointInPolygon(bx, by, contour);
  });

  return { points: pontos, triangles: triangulos, boundaryCount: contornoDenso.length };
}
