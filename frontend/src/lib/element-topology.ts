export const ELEMENT_IDS = ["tet4", "tet10", "hex8", "hex27"] as const;
export type ElementType = (typeof ELEMENT_IDS)[number];

/** Saved selection takes priority; suffix recovers legacy demo recipes. */
export function resolveElementType(
  value: unknown,
  simulationId = "",
): ElementType {
  const explicit = typeof value === "string" ? value.toLowerCase() : "";
  if (ELEMENT_IDS.includes(explicit as ElementType))
    return explicit as ElementType;
  return (
    ELEMENT_IDS.find((type) => simulationId.endsWith(`-${type}`)) ?? "tet4"
  );
}

const HEX_EDGES = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];
const HEX_FACES = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [1, 2, 6, 5],
  [2, 3, 7, 6],
  [3, 0, 4, 7],
];
const TETS = [
  [0, 1, 2, 6],
  [0, 2, 3, 6],
  [0, 3, 7, 6],
  [0, 7, 4, 6],
  [0, 4, 5, 6],
  [0, 5, 1, 6],
];
const TET_EDGES = [
  [0, 1],
  [0, 2],
  [0, 3],
  [1, 2],
  [1, 3],
  [2, 3],
];

/** Explicit connectivity for the analytical display mesh, never a FEM result. */
export function buildElementTopology(
  vertices: number[],
  hexes: number[][],
  type: ElementType,
  onNode?: (index: number, corners: number[]) => void,
) {
  const quadratic = type === "tet10" || type === "hex27";
  const tetrahedral = type.startsWith("tet");
  const shared = new Map<string, number>();
  const edges = new Set<string>();
  const elements: number[][] = [];
  const nodeSet = new Set<number>();
  const addEdge = (a: number, b: number) =>
    edges.add(a < b ? `${a}_${b}` : `${b}_${a}`);
  const averageNode = (ids: number[]) => {
    const key = [...ids].sort((a, b) => a - b).join("_");
    const found = shared.get(key);
    if (found !== undefined) return found;
    const index = vertices.length / 3;
    for (let axis = 0; axis < 3; axis++)
      vertices.push(
        ids.reduce((sum, id) => sum + vertices[3 * id + axis], 0) / ids.length,
      );
    onNode?.(index, ids);
    shared.set(key, index);
    return index;
  };
  for (const hex of hexes) {
    for (const corners of tetrahedral
      ? TETS.map((tet) => tet.map((i) => hex[i]))
      : [hex]) {
      const element = [...corners];
      for (const [a, b] of tetrahedral ? TET_EDGES : HEX_EDGES) {
        if (quadratic) {
          const mid = averageNode([corners[a], corners[b]]);
          element.push(mid);
          addEdge(corners[a], mid);
          addEdge(mid, corners[b]);
        } else addEdge(corners[a], corners[b]);
      }
      if (type === "hex27") {
        for (const face of HEX_FACES)
          element.push(averageNode(face.map((i) => corners[i])));
        element.push(averageNode(corners));
      }
      elements.push(element);
      for (const node of element) nodeSet.add(node);
    }
  }
  return {
    edges: [...edges].flatMap((key) => key.split("_").map(Number)),
    elements,
    node_indices: [...nodeSet],
    element_type: type,
  };
}

/** Legacy surface payloads preserve every supplied edge; never erase diagonals by length. */
export function surfaceEdges(cells: number[]): number[] {
  const edges = new Set<string>();
  for (let ptr = 0; ptr < cells.length; ) {
    const n = cells[ptr];
    if (!Number.isInteger(n) || n < 3 || ptr + n >= cells.length) break;
    for (let i = 0; i < n; i++) {
      const a = cells[ptr + 1 + i],
        b = cells[ptr + 1 + ((i + 1) % n)];
      edges.add(a < b ? `${a}_${b}` : `${b}_${a}`);
    }
    ptr += n + 1;
  }
  return [...edges].flatMap((key) => key.split("_").map(Number));
}
