import type { Bounds, MeshData } from "@/components/viewer/vtk-viewer";

/**
 * Geometria de enquadramento da malha — a matemática que o `VtkViewer` fazia
 * em `useMemo`/`useEffect` internos e que o palco persistente (`FieldStage`)
 * agora também precisa, já que é ele quem monta a `VtkScene`.
 *
 * Funções puras, sem React: caixa envolvente, exagero vertical automático e a
 * caixa já exagerada (o que a câmera e a grade realmente enquadram).
 *
 * Origem: `frontend/src/components/viewer/vtk-viewer.tsx` — cópia literal da
 * lógica (mesmos limiares, mesmos épsilons). O `VtkViewer` continua com a sua
 * própria cópia porque esta tarefa não tem mandato para alterar o corpo dele;
 * ele está órfão (nenhuma rota o monta) e a Task 19 o remove, o que fecha a
 * duplicação. Enquanto isso, ESTE arquivo é a fonte para o palco.
 */

export type { Bounds };

/**
 * Caixa envolvente alinhada aos eixos dos vértices da malha (unidades de mundo).
 * `null` quando não há vértices — sem malha não se inventa geometria.
 */
export function computeMeshBounds(
  vertices: MeshData["vertices"] | undefined | null,
): Bounds | null {
  if (!vertices || vertices.length === 0) return null;
  let xMin = Infinity,
    yMin = Infinity,
    zMin = Infinity;
  let xMax = -Infinity,
    yMax = -Infinity,
    zMax = -Infinity;
  for (let i = 0; i < vertices.length; i += 3) {
    const x = vertices[i],
      y = vertices[i + 1],
      z = vertices[i + 2];
    if (x < xMin) xMin = x;
    if (x > xMax) xMax = x;
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
    if (z < zMin) zMin = z;
    if (z > zMax) zMax = z;
  }
  const size: [number, number, number] = [xMax - xMin, yMax - yMin, zMax - zMin];
  const center: [number, number, number] = [
    (xMin + xMax) / 2,
    (yMin + yMax) / 2,
    (zMin + zMax) / 2,
  ];
  const radius = Math.max(Math.hypot(size[0], size[1], size[2]) / 2, 1e-3);
  return { center, size, min: [xMin, yMin, zMin], max: [xMax, yMax, zMax], radius };
}

/**
 * Achatamento a partir do qual o palco adota o exagero do herói (×1,8).
 * Volve (malha real: 5,4 × 5,0 × 0,725 km → achatamento 7,45) cai aqui; o
 * bloco padrão 1 × 1 × 10 m (0,1) e qualquer corpo compacto continuam em ×1.
 */
export const MODERATE_FLATNESS = 4;
/** Exagero do herói (`HERO_VOLVE_MESH_OPTIONS.zExaggeration`). */
export const MODERATE_Z_EXAGGERATION = 1.8;

/**
 * Exagero vertical inicial para geometrias achatadas (lajes de reservatório
 * reais). Apenas visual — a física não é tocada, e a página rotula o valor
 * "(visual)". Degraus: ≥ 50 → ×20, ≥ 20 → ×10, ≥ 8 → ×5, ≥ 4 → ×1,8
 * (achatamento moderado, o mesmo exagero do herói), abaixo disso ×1.
 */
export function autoZExaggeration(bounds: Bounds | null): number {
  if (!bounds) return 1;
  const flatness =
    Math.max(bounds.size[0], bounds.size[1]) / Math.max(bounds.size[2], 1e-9);
  return flatness >= 50
    ? 20
    : flatness >= 20
      ? 10
      : flatness >= 8
        ? 5
        : flatness >= MODERATE_FLATNESS
          ? MODERATE_Z_EXAGGERATION
          : 1;
}

/**
 * Caixa da cena já exagerada em Z — o que a câmera e a grade enquadram.
 * Devolve a própria `bounds` quando o exagero é 1 (identidade, sem alocar).
 */
export function scaleBoundsZ(bounds: Bounds | null, zScale: number): Bounds | null {
  if (!bounds) return null;
  if (zScale === 1) return bounds;
  const size: [number, number, number] = [
    bounds.size[0],
    bounds.size[1],
    bounds.size[2] * zScale,
  ];
  return {
    center: [bounds.center[0], bounds.center[1], bounds.center[2] * zScale],
    size,
    min: [bounds.min[0], bounds.min[1], bounds.min[2] * zScale],
    max: [bounds.max[0], bounds.max[1], bounds.max[2] * zScale],
    radius: Math.max(Math.hypot(size[0], size[1], size[2]) / 2, 1e-3),
  };
}
