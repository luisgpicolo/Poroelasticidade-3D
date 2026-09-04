"use client";

/**
 * Abertura da plataforma: o reservatório real de Volve como objeto 3D
 * interativo. Sob o cursor acende um realce translúcido que revela a
 * triangulação da superfície e decai em poucos décimos de unidade; arrastar
 * gira o objeto; soltar devolve a rotação automática depois de dois segundos.
 *
 * O realce é ACROMÁTICO (ver `ripple-material.ts`): ele modula luz, não cor, e
 * portanto não desloca o matiz da escala Turbo que pinta a profundidade.
 *
 * Todo número em tela vem de `volve.json`. Nenhum valor digitado.
 */

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Canvas, useFrame, type ThreeEvent } from "@react-three/fiber";
import { Environment, Lightformer, OrbitControls } from "@react-three/drei";
import { Vector3, type Group, type Mesh } from "three";

import volve from "@/lib/reservoir-grids/volve.json";
import { useStageStore } from "@/lib/stores/stage";
import { ChannelReadout, HudText, MicroLabel } from "@/components/ui/hud";
import { buildVolveMesh, createVolveGeometry } from "./volve-geometry";
import { buildReadouts } from "./readouts";
import {
  ACCENT_FALLBACK,
  approachFactor,
  createHighlightMaterial,
} from "./ripple-material";
import {
  HERO_CAMERA_FOV,
  HERO_CAMERA_POSITION,
  HERO_MAX_DISTANCE,
  HERO_MIN_DISTANCE,
} from "./framing";
import {
  FIELD_SCALE_TAU,
  fieldScale,
  useOvertureScroll,
} from "./overture-scroll";

/* ═══════════════════════════════════════════════════════════════════════════
   Constantes de interação

   Não há emissão de eventos: o realce PERSEGUE a posição atual do ponteiro,
   quadro a quadro. A versão anterior emitia ondas em disparos discretos
   (intervalo mínimo + passo mínimo do cursor) e o efeito piscava em degraus —
   era a "brusquidão" relatada.
   ═══════════════════════════════════════════════════════════════════════════ */

/** Constante de tempo do centro rápido, em segundos. Curta: cola no ponteiro. */
const CORE_TAU = 0.045;
/** Constante de tempo da esteira. Longa o bastante para desenhar rastro. */
const WAKE_TAU = 0.2;
/** Constante de tempo da entrada do realce, ao pousar sobre o objeto. */
const PRESENCE_IN_TAU = 0.08;
/** Constante de tempo da saída — é o que evita corte seco ao deixar a malha. */
const PRESENCE_OUT_TAU = 0.3;
/**
 * Teto do passo de integração, em segundos. Uma aba em segundo plano devolve
 * `delta` de vários segundos no primeiro quadro de volta; sem o teto o realce
 * saltaria de uma ponta à outra assim que a aba voltasse ao foco.
 */
const MAX_STEP_SECONDS = 0.05;
/** Abaixo disto o realce é considerado apagado e para de consumir quadros. */
const PRESENCE_EPSILON = 1e-4;
/** Tempo até a rotação automática voltar depois de soltar o objeto. */
const AUTOROTATE_RESUME_MS = 2000;

/* ═══════════════════════════════════════════════════════════════════════════
   Dado real — lido do JSON, nunca digitado
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * As leituras vivem em `./readouts` para poderem ser testadas sem montar a
 * cena 3D — é lá que fica travado que a fração de células ativas sai da máscara
 * renderizada, e não do campo `active_fraction` do JSON.
 */
const READOUTS = buildReadouts(volve);

/* ═══════════════════════════════════════════════════════════════════════════
   Ambiente
   ═══════════════════════════════════════════════════════════════════════════ */

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  return reduced;
}

/** `null` enquanto não se sabe; `false` quando não há contexto WebGL. */
function useWebGLSupport(): boolean | null {
  const [supported, setSupported] = useState<boolean | null>(null);

  useEffect(() => {
    try {
      const probe = document.createElement("canvas");
      const context =
        probe.getContext("webgl2") ?? probe.getContext("webgl");
      setSupported(context !== null);
    } catch {
      setSupported(false);
    }
  }, []);

  return supported;
}

/* ═══════════════════════════════════════════════════════════════════════════
   Malha e ondas
   ═══════════════════════════════════════════════════════════════════════════ */

function ReservoirMesh({ reducedMotion }: { reducedMotion: boolean }) {
  const meshRef = useRef<Mesh>(null);

  const { geometry, material, uniforms } = useMemo(() => {
    const mesh = buildVolveMesh(volve, { zExaggeration: 1 });
    const { material: mat, uniforms: uni } = createHighlightMaterial();
    return { geometry: createVolveGeometry(mesh), material: mat, uniforms: uni };
  }, []);

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  /** Último ponto de contato do ponteiro, em espaço LOCAL da malha. */
  const targetRef = useRef(new Vector3());
  /** Alvo de presença: 1 com o ponteiro sobre o objeto, 0 fora dele. */
  const presenceTargetRef = useRef(0);
  /** Falso até o primeiro contato — antes disso não há centro que perseguir. */
  const seededRef = useRef(false);

  useFrame((_state, delta) => {
    const target = presenceTargetRef.current;
    const presence = uniforms.uPresence.value;

    // Nada a integrar: realce apagado e ponteiro fora. Sai antes de mexer em
    // uniform algum, para não marcar o material como sujo à toa.
    if (target === 0 && presence < PRESENCE_EPSILON) {
      if (presence !== 0) uniforms.uPresence.value = 0;
      return;
    }

    const step = Math.min(delta, MAX_STEP_SECONDS);

    // `prefers-reduced-motion`: o realce não viaja nem pulsa. A posição salta
    // direto para o cursor e a esteira coincide com ele — sobra um realce
    // estático sob o ponteiro, que só entra e sai por fusão de intensidade.
    if (reducedMotion) {
      uniforms.uCursor.value.copy(targetRef.current);
      uniforms.uWake.value.copy(targetRef.current);
    } else {
      uniforms.uCursor.value.lerp(targetRef.current, approachFactor(step, CORE_TAU));
      uniforms.uWake.value.lerp(uniforms.uCursor.value, approachFactor(step, WAKE_TAU));
    }

    const tau = target > presence ? PRESENCE_IN_TAU : PRESENCE_OUT_TAU;
    const next = presence + (target - presence) * approachFactor(step, tau);
    uniforms.uPresence.value =
      target === 0 && next < PRESENCE_EPSILON ? 0 : next;
  });

  const handlePointerMove = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      const mesh = meshRef.current;
      if (!mesh) return;

      // `event.point` chega em espaço de MUNDO; o shader compara com
      // `position`, que é local. Sem esta conversão o realce nasce fora do lugar.
      mesh.worldToLocal(targetRef.current.copy(event.point));

      // Primeiro contato: ancorar os dois centros no ponto, senão o realce
      // varreria a malha desde a origem até o cursor no quadro seguinte.
      if (!seededRef.current) {
        seededRef.current = true;
        uniforms.uCursor.value.copy(targetRef.current);
        uniforms.uWake.value.copy(targetRef.current);
      }

      presenceTargetRef.current = 1;
    },
    [uniforms],
  );

  const handlePointerOut = useCallback(() => {
    presenceTargetRef.current = 0;
  }, []);

  return (
    <mesh
      ref={meshRef}
      geometry={geometry}
      material={material}
      onPointerMove={handlePointerMove}
      onPointerOut={handlePointerOut}
    />
  );
}

/**
 * O grupo que a rolagem encolhe.
 *
 * Por que o encolhimento é aqui e não na câmera: a câmera pertence ao
 * `OrbitControls` (é ele quem escreve `camera.position` a cada quadro, com
 * amortecimento), então mexer nela por fora vira uma disputa em que os dois
 * lados escrevem o mesmo campo. O grupo é território livre.
 *
 * E por que isso NÃO quebra o realce calibrado em 0,50 unidades de malha: o
 * shader compara `position` — coordenada **local** do vértice — com `uCursor`,
 * que chega por `mesh.worldToLocal(...)`. Uma escala no pai desfaz-se
 * exatamente nas duas pontas dessa conta. O alcance continua 0,50 u de malha,
 * isto é, os mesmos 18 % da diagonal do objeto, em qualquer tamanho na tela.
 * A escala PROIBIDA pela ruling 3 é a que cresceria a geometria para o campo
 * aparecer maior — essa continua não existindo: quem dá o tamanho é a câmera.
 */
function FieldGroup({
  progressRef,
  reducedMotion,
  children,
}: {
  progressRef: RefObject<number>;
  reducedMotion: boolean;
  children: ReactNode;
}) {
  const groupRef = useRef<Group>(null);
  /** Escala aplicada, que persegue a escala-alvo da rolagem. */
  const appliedRef = useRef(1);

  useFrame((_state, delta) => {
    const group = groupRef.current;
    if (!group) return;

    const target = fieldScale(progressRef.current);
    if (reducedMotion) {
      appliedRef.current = target;
    } else {
      // Mesma integração exponencial do realce (independente da taxa de
      // quadros). Ela existe porque a roda do mouse entrega degraus de dezenas
      // de pixels: sem suavizar, o campo pula de tamanho a cada clique da roda.
      appliedRef.current +=
        (target - appliedRef.current) *
        approachFactor(Math.min(delta, MAX_STEP_SECONDS), FIELD_SCALE_TAU);
    }

    group.scale.setScalar(appliedRef.current);
  });

  return <group ref={groupRef}>{children}</group>;
}

function Scene({
  autoRotate,
  reducedMotion,
  progressRef,
  onDragStart,
  onDragEnd,
}: {
  autoRotate: boolean;
  reducedMotion: boolean;
  progressRef: RefObject<number>;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  return (
    <>
      {/* Ambiente procedural: `Lightformer` como filhos são gerados na GPU em
          tempo de execução, sem baixar HDRI de CDN — ao contrário de `preset=`.
          É o que dá ao material transmissivo algo para refratar; sem isso o
          objeto renderiza a ~8% de alpha sobre preto e some. As cores são do
          design system, então os reflexos nas facetas são da identidade. */}
      <Environment resolution={256} frames={1}>
        <Lightformer intensity={2.2} position={[0, 3, 2]} scale={[6, 3, 1]} color="#dff7f2" />
        <Lightformer intensity={1.4} position={[-4, 1, 1]} scale={[3, 6, 1]} color="#2dd4bf" />
        <Lightformer intensity={1.1} position={[4, -1, 1]} scale={[3, 6, 1]} color="#fbbf24" />
        <Lightformer intensity={0.8} position={[0, -3, 1]} scale={[6, 2, 1]} color="#8a8aa3" />
      </Environment>

      <ambientLight intensity={0.45} />
      <directionalLight position={[4, 6, 3]} intensity={2.4} />
      <directionalLight
        position={[-5, 2.5, -4]}
        intensity={1.3}
        color={ACCENT_FALLBACK}
      />
      {/* Terceira luz: preenchimento por baixo, herdada de quando não havia
          ambiente. O Lightformer inferior hoje cobre boa parte desse papel,
          então ela é candidata a sair — mas removê-la é mudança visual, e nesta
          rodada não havia como subir servidor para conferir. Fica, declarada. */}
      <directionalLight position={[0, -4, 2]} intensity={0.6} />

      <FieldGroup progressRef={progressRef} reducedMotion={reducedMotion}>
        <ReservoirMesh reducedMotion={reducedMotion} />
      </FieldGroup>

      <OrbitControls
        enableZoom={false}
        minDistance={HERO_MIN_DISTANCE}
        maxDistance={HERO_MAX_DISTANCE}
        enablePan={false}
        autoRotate={autoRotate}
        autoRotateSpeed={0.35}
        enableDamping
        dampingFactor={0.08}
        onStart={onDragStart}
        onEnd={onDragEnd}
      />
    </>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   Sobreposições em HTML
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Espaçamento vai em estilo inline, não em utilidade do Tailwind: o reset
 * não-camadado de `globals.css` (`* { margin: 0; padding: 0 }`) vence
 * `@layer utilities`, então `p-8`/`mt-6` e companhia chegam zerados. As demais
 * utilidades (flex, cor, borda, raio, gap) continuam valendo.
 */
function EnterButton() {
  return (
    <Link
      href="/dashboard"
      className={
        "pointer-events-auto inline-flex min-h-[44px] items-center justify-center " +
        "rounded-md bg-accent text-[color:var(--bg-base)] " +
        "font-medium transition-colors hover:bg-accent-hover " +
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 " +
        "focus-visible:outline-[color:var(--accent-hover)]"
      }
      style={{
        fontSize: "var(--text-md)",
        paddingInline: "var(--space-6)",
      }}
    >
      Entrar na plataforma
    </Link>
  );
}

function Attribution() {
  return (
    <MicroLabel className="pointer-events-auto block max-w-[46ch] leading-normal">
      {volve.credit} · {volve.license} ·{" "}
      <a
        href={volve.source_url}
        target="_blank"
        rel="noreferrer noopener"
        className="underline decoration-dotted underline-offset-2 hover:text-accent focus-visible:text-accent"
      >
        {volve.source_url}
      </a>
    </MicroLabel>
  );
}

function Readouts() {
  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-4 sm:flex sm:flex-row sm:items-end sm:gap-8">
      {READOUTS.map((row) => (
        <ChannelReadout
          key={row.label}
          label={row.label}
          value={row.value}
          unit={row.unit}
          tone="neutral"
        />
      ))}
    </div>
  );
}

const TITLE_STYLE = {
  fontSize: "clamp(44px, 7vw, var(--text-display))",
  lineHeight: "var(--leading-display)",
  letterSpacing: "var(--tracking-display)",
  marginTop: "var(--space-3)",
} as const;

const LEAD_STYLE = {
  fontSize: "var(--text-md)",
  lineHeight: "var(--leading-normal)",
  marginTop: "var(--space-4)",
} as const;

/** Estado honesto quando não há WebGL: os mesmos números, sem a cena. */
function NoWebGLFallback() {
  return (
    <div
      className="flex h-full w-full flex-col justify-center gap-8"
      style={{ padding: "var(--space-8)" }}
    >
      <div>
        <MicroLabel>Reservatório · Mar do Norte</MicroLabel>
        <HudText as="h1" className="block font-medium" style={TITLE_STYLE}>
          {volve.name}
        </HudText>
        <HudText
          as="p"
          tone="secondary"
          className="block max-w-[52ch]"
          style={LEAD_STYLE}
        >
          Esta máquina não expôs um contexto WebGL, então a cena 3D não pôde ser
          desenhada. Os números do reservatório continuam aqui, e a plataforma
          continua acessível.
        </HudText>
      </div>
      <Readouts />
      <div>
        <EnterButton />
      </div>
      <Attribution />
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   Herói
   ═══════════════════════════════════════════════════════════════════════════ */

export interface ReservoirHeroProps {
  /**
   * O contêiner que rola — o `overflow-y-auto` da rota `/`.
   *
   * Vem por prop e não é procurado aqui dentro: o herói não sabe (nem deve
   * saber) qual ancestral é o que rola, e `document.querySelector` amarraria o
   * componente à marcação de uma rota específica. Sem ele o herói continua
   * funcionando — fica só sem a transição de entrada.
   */
  scrollRef?: RefObject<HTMLElement | null>;
}

export function ReservoirHero({ scrollRef }: ReservoirHeroProps = {}) {
  const reducedMotion = usePrefersReducedMotion();
  const webglSupported = useWebGLSupport();
  const [autoRotate, setAutoRotate] = useState(true);
  const resumeRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* ── Transição abertura → plataforma ─────────────────────────────────
   * O progresso mora numa `ref` porque quem o consome é o `useFrame` da cena,
   * a 60 Hz. Passá-lo por `useState` reconciliaria a árvore do herói inteira a
   * cada evento de rolagem — inclusive as leituras, o botão e a atribuição,
   * que não mudam nunca. */
  const progressRef = useRef(0);
  const overture = useStageStore((s) => s.overture);
  const setOverture = useStageStore((s) => s.setOverture);
  const fallbackScrollRef = useRef<HTMLElement | null>(null);

  useOvertureScroll({
    containerRef: scrollRef ?? fallbackScrollRef,
    progressRef,
    overture,
    setOverture,
  });

  const clearResume = useCallback(() => {
    if (resumeRef.current !== null) {
      clearTimeout(resumeRef.current);
      resumeRef.current = null;
    }
  }, []);

  const handleDragStart = useCallback(() => {
    clearResume();
    setAutoRotate(false);
  }, [clearResume]);

  const handleDragEnd = useCallback(() => {
    clearResume();
    if (reducedMotion) return;
    resumeRef.current = setTimeout(() => {
      resumeRef.current = null;
      setAutoRotate(true);
    }, AUTOROTATE_RESUME_MS);
  }, [clearResume, reducedMotion]);

  useEffect(() => clearResume, [clearResume]);

  // `prefers-reduced-motion`: malha parada. O realce sob o cursor continua,
  // porque não viaja nem pulsa — ele apenas acende onde o ponteiro está.
  useEffect(() => {
    if (reducedMotion) {
      clearResume();
      setAutoRotate(false);
    }
  }, [reducedMotion, clearResume]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-base">
      {/* Cena */}
      <div className="absolute inset-0">
        {webglSupported === false ? (
          <NoWebGLFallback />
        ) : webglSupported === true ? (
          <Canvas
            camera={{ position: HERO_CAMERA_POSITION, fov: HERO_CAMERA_FOV }}
            dpr={[1, 2]}
            gl={{ antialias: true, alpha: true }}
          >
            <Scene
              autoRotate={autoRotate && !reducedMotion}
              reducedMotion={reducedMotion}
              progressRef={progressRef}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            />
          </Canvas>
        ) : null}
      </div>

      {/* Sobreposições — não capturam o ponteiro, exceto onde é preciso */}
      {webglSupported !== false ? (
        <div
          className="pointer-events-none absolute inset-0 flex flex-col justify-between"
          style={{ padding: "var(--space-8)" }}
        >
          <header className="max-w-[46ch]">
            <MicroLabel>Reservatório · Mar do Norte</MicroLabel>
            <HudText as="h1" className="block font-medium" style={TITLE_STYLE}>
              {volve.name}
            </HudText>
            <HudText as="p" tone="secondary" className="block" style={LEAD_STYLE}>
              Malha real do campo, com a silhueta recortada pela própria máscara
              de células ativas. A cor é a profundidade do topo em Turbo; a luz
              corre pelas facetas por onde o cursor passa.
            </HudText>

            <div
              className="flex flex-wrap items-center gap-4"
              style={{ marginTop: "var(--space-8)" }}
            >
              <EnterButton />
              <MicroLabel className="text-disabled">
                passe o mouse sobre o reservatório · arraste para girar
              </MicroLabel>
            </div>
          </header>

          <div className="flex flex-wrap items-end justify-between gap-8">
            <Attribution />
            <Readouts />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default ReservoirHero;
