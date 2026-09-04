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
 * Escolhida pela medição em `hero-framing.test.ts`: é o valor que põe a
 * silhueta do campo em ~60 % da largura útil a 1440×900 (a faixa pedida é
 * 55-65 %), contra os ~38 % da distância anterior.
 */
export const HERO_CAMERA_DISTANCE = 2.62;

/** Abertura vertical da câmera, em graus. Mantida — quem cresceu foi a dolly. */
export const HERO_CAMERA_FOV = 42;

/**
 * Limites da dolly do usuário (`OrbitControls`).
 *
 * `min` não pode deixar a câmera entrar na malha: a maior distância do centro
 * a um vértice de Volve normalizado é 1,236 (medido em `hero-framing.test.ts`),
 * então 1,7 mantém o plano de perto fora do sólido com folga. `max` impede
 * "perder" o campo — a 6,0 a silhueta ainda cobre 22 % da largura no ângulo
 * inicial e 26 % na média do giro, que continua legível.
 */
export const HERO_MIN_DISTANCE = 1.7;
export const HERO_MAX_DISTANCE = 6;

/** Passo multiplicativo de cada clique nos botões +/− de zoom. */
export const HERO_ZOOM_STEP = 1.18;

/** Posição inicial da câmera, já pronta para o `<Canvas camera={...}>`. */
export const HERO_CAMERA_POSITION: [number, number, number] = [
  HERO_CAMERA_DIRECTION[0] * HERO_CAMERA_DISTANCE,
  HERO_CAMERA_DIRECTION[1] * HERO_CAMERA_DISTANCE,
  HERO_CAMERA_DIRECTION[2] * HERO_CAMERA_DISTANCE,
];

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
  const count = Math.floor(positions.length / 3);
  if (count === 0) return 0;

  const eye = camera.position;
  // Alvo do `OrbitControls` é a origem, e é para lá que a câmera olha.
  const forward = norm(sub([0, 0, 0], eye));
  const right = norm(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);

  // Meia-largura do plano de projeção a uma unidade de profundidade.
  const halfHeight = Math.tan((camera.fov * Math.PI) / 360);
  const halfWidth = halfHeight * camera.aspect;

  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);

  let minX = Infinity;
  let maxX = -Infinity;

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
    if (ndcX < minX) minX = ndcX;
    if (ndcX > maxX) maxX = ndcX;
  }

  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return 0;
  // NDC vai de -1 a 1: a largura inteira da viewport vale 2.
  return (maxX - minX) / 2;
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
