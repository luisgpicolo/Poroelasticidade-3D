/**
 * Enquadramento da abertura — a conta que decide QUANTO da tela o campo ocupa.
 *
 * Existe separado de `reservoir-hero.tsx` por duas razões:
 *
 * 1. **É a única forma de medir o pedido do dono sem olhômetro.** "O
 *    reservatório está pequeno, gostaria que ficasse maior" vira aqui um
 *    número: a fração da largura útil coberta pela silhueta projetada do
 *    campo. `tests/components/hero-framing.test.ts` trava esse número.
 * 2. **A malha NÃO pode ser escalada para crescer.** O realce sob o cursor
 *    (`ripple-material.ts`) tem alcance calibrado em 0,50 unidades de malha;
 *    escalar a geometria mudaria o alcance sem que nada apitasse. Então o
 *    tamanho em tela é função só de `câmera` e `fov` — e este módulo é onde
 *    esses dois valores moram, longe de qualquer `scale`.
 *
 * A projeção aqui é a mesma de uma `PerspectiveCamera` do three olhando para a
 * origem (que é o alvo do `OrbitControls`): matriz de vista por `lookAt`,
 * divisão por profundidade, NDC em `[-1, 1]`. Ela não importa nada do three —
 * é aritmética pura, e roda em Node sem WebGL.
 */

/* ═══════════════════════════════════════════════════════════════════════════
   Constantes de câmera — a fonte única
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Direção da câmera na abertura, normalizada.
 *
 * É a direção original (`[2.6, 1.8, 2.6]`) preservada: o ângulo de ataque
 * agradava, o que não agradava era a distância. Separar direção de distância
 * deixa isso explícito — mexer no tamanho não mexe no ângulo.
 */
export const HERO_CAMERA_DIRECTION: readonly [number, number, number] = (() => {
  const raw: [number, number, number] = [2.6, 1.8, 2.6];
  const len = Math.hypot(raw[0], raw[1], raw[2]);
  return [raw[0] / len, raw[1] / len, raw[2] / len] as const;
})();

/** Distância da câmera à origem antes desta rodada: `|[2.6, 1.8, 2.6]|`. */
export const LEGACY_CAMERA_DISTANCE = Math.hypot(2.6, 1.8, 2.6);

/**
 * Distância da câmera na abertura.
 *
 * Escolhida pela medição em `hero-framing.test.ts`: mantém Volve em cerca de
 * 52-62% da largura útil e dá margem aos campos mais largos durante o giro.
 * Em retrato a função responsiva aproxima novamente a câmera.
 */
export const HERO_CAMERA_DISTANCE = 2.75;

/** Abertura vertical da câmera, em graus. Mantida — quem cresceu foi a dolly. */
export const HERO_CAMERA_FOV = 42;

/** Posição inicial da câmera, já pronta para o `<Canvas camera={...}>`. */
export const HERO_CAMERA_POSITION: [number, number, number] = [
  HERO_CAMERA_DIRECTION[0] * HERO_CAMERA_DISTANCE,
  HERO_CAMERA_DIRECTION[1] * HERO_CAMERA_DISTANCE,
  HERO_CAMERA_DIRECTION[2] * HERO_CAMERA_DISTANCE,
];

/** The desktop aspect used to calibrate `HERO_CAMERA_DISTANCE`. */
export const HERO_DESKTOP_ASPECT = 16 / 10;

/** 0 on square/wider viewports, 1 by a 3:2 portrait viewport. */
function portraitBlend(aspect: number): number {
  return Math.min(1, Math.max(0, (1 - aspect) / 0.4));
}

/**
 * Camera distance that preserves a complete rotating field on narrow screens.
 *
 * A fixed perspective camera made the same two-unit field nearly three times
 * wider on a 504px portrait viewport than on desktop. Dolly the camera back
 * instead of scaling the mesh: pointer coordinates remain in the mesh's local
 * space and the cursor effect retains its measured radius.
 */
export function heroCameraDistanceForAspect(aspect: number): number {
  if (!(aspect > 0)) return HERO_CAMERA_DISTANCE;
  const safeAspect = Math.max(aspect, 0.1);
  const portrait = portraitBlend(aspect);
  const narrowFactor = Math.max(1, HERO_DESKTOP_ASPECT / safeAspect);
  // The irregular mask is widest at some yaw angles. Portrait needs extra
  // clearance beyond the aspect ratio alone so those rotations never crop.
  // Blend continuously through aspect=1 so mobile browser chrome or an
  // orientation resize never causes a visible camera snap.
  // Desktop needs 2.75 units for tall Johansen at every yaw. Portrait has far
  // more vertical room, so it can blend back to the former 2.62 base distance.
  // The previous 1.35 portrait multiplier left a large empty moat; 1.04 keeps
  // clearance while producing a measured 20-30% apparent size increase.
  const effectiveBaseDistance = HERO_CAMERA_DISTANCE - (HERO_CAMERA_DISTANCE - 2.62) * portrait;
  const mobileClearance = 1 + 0.04 * portrait;
  return effectiveBaseDistance * narrowFactor * mobileClearance;
}

/**
 * The desktop target sits slightly below the mesh center, using the otherwise
 * empty upper half of the viewport to keep tall real fields fully visible.
 * Portrait progressively moves the field below the introductory copy.
 */
export function heroTargetForAspect(aspect: number): readonly [number, number, number] {
  return [0, -0.28 + 0.76 * portraitBlend(aspect), 0];
}

/* ═══════════════════════════════════════════════════════════════════════════
   Projeção
   ═══════════════════════════════════════════════════════════════════════════ */

export interface FramingCamera {
  /** Posição da câmera em espaço de mundo. */
  position: readonly [number, number, number];
  /** Abertura vertical em graus. */
  fov: number;
  /** Largura / altura da área de desenho. */
  aspect: number;
  /** Alvo da câmera. Ausente preserva a API histórica e significa a origem. */
  target?: readonly [number, number, number];
}

export interface ProjectedBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const sub = (
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

const cross = (
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): [number, number, number] => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

const dot = (
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const norm = (v: readonly [number, number, number]): [number, number, number] => {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 0 ? [v[0] / len, v[1] / len, v[2] / len] : [0, 0, 0];
};

/**
 * Fração da largura da área de desenho coberta pela silhueta projetada.
 *
 * Recebe as posições cruas da malha (`x, y, z` por vértice) e um giro em torno
 * de Y — a rotação automática muda a silhueta, então a medição só significa
 * alguma coisa se disser em que ângulo foi feita.
 *
 * Retorna `0` para malha vazia, e satura em `1` quando a silhueta transborda a
 * viewport (o valor bruto, sem recorte, continua disponível em
 * `projectedWidthFractionRaw`).
 */
export function projectedWidthFraction(
  positions: Float32Array | number[],
  camera: FramingCamera,
  yaw = 0,
): number {
  return Math.min(1, projectedWidthFractionRaw(positions, camera, yaw));
}

/** Como acima, sem saturar em 1 — é o valor que os testes comparam. */
export function projectedWidthFractionRaw(
  positions: Float32Array | number[],
  camera: FramingCamera,
  yaw = 0,
): number {
  const bounds = projectedBoundsRaw(positions, camera, yaw);
  if (!bounds) return 0;
  return (bounds.maxX - bounds.minX) / 2;
}

/** Limites NDC sem recorte; cada eixo da viewport ocupa `[-1, 1]`. */
export function projectedBoundsRaw(
  positions: Float32Array | number[],
  camera: FramingCamera,
  yaw = 0,
): ProjectedBounds | null {
  const count = Math.floor(positions.length / 3);
  if (count === 0) return null;

  const eye = camera.position;
  const target: readonly [number, number, number] = camera.target ?? [0, 0, 0];
  const forward = norm(sub(target, eye));
  const right = norm(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);

  // Meia-largura do plano de projeção a uma unidade de profundidade.
  const halfHeight = Math.tan((camera.fov * Math.PI) / 360);
  const halfWidth = halfHeight * camera.aspect;

  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let v = 0; v < count; v += 1) {
    const px = positions[v * 3];
    const py = positions[v * 3 + 1];
    const pz = positions[v * 3 + 2];

    // Giro em torno de Y — o mesmo eixo do `autoRotate`.
    const rx = px * cos + pz * sin;
    const rz = -px * sin + pz * cos;

    const d: [number, number, number] = [rx - eye[0], py - eye[1], rz - eye[2]];
    const depth = dot(d, forward);
    // Atrás da câmera: ignorado. Com a câmera fora do sólido isso não ocorre,
    // mas dividir por profundidade negativa espelharia o ponto em silêncio.
    if (depth <= 1e-6) continue;

    const ndcX = dot(d, right) / (depth * halfWidth);
    const ndcY = dot(d, up) / (depth * halfHeight);
    if (ndcX < minX) minX = ndcX;
    if (ndcX > maxX) maxX = ndcX;
    if (ndcY < minY) minY = ndcY;
    if (ndcY > maxY) maxY = ndcY;
  }

  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxY)
  ) return null;
  return { minX, maxX, minY, maxY };
}

/**
 * Fração média e máxima ao longo de um giro completo.
 *
 * A silhueta de um campo não é um disco: Volve é 2,000 × 1,851, então a mesma
 * câmera vê 8 % a mais de largura num ângulo do que no outro. Reportar um
 * único ângulo esconderia isso.
 */
export function widthFractionOverSpin(
  positions: Float32Array | number[],
  camera: FramingCamera,
  samples = 72,
): { min: number; mean: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let i = 0; i < samples; i += 1) {
    const f = projectedWidthFractionRaw(
      positions,
      camera,
      (i / samples) * Math.PI * 2,
    );
    sum += f;
    if (f < min) min = f;
    if (f > max) max = f;
  }
  return { min, mean: sum / samples, max };
}
