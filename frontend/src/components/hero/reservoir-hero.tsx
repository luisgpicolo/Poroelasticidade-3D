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
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Environment, Lightformer, OrbitControls } from "@react-three/drei";
import { Vector3, type Group, type Mesh } from "three";

import { useStageStore } from "@/lib/stores/stage";
import { cn } from "@/lib/utils";
import { ChannelReadout, HudText, MicroLabel } from "@/components/ui/hud";
import { Mark } from "@/components/ui/mark";
import { buildVolveMesh, createVolveGeometry, HERO_VOLVE_MESH_OPTIONS } from "./volve-geometry";
import { buildReadouts } from "./readouts";
import {
  DEFAULT_HERO_FIELD,
  heroField,
  nextFieldId,
  type HeroFieldId,
  type HeroGrid,
} from "./fields";
import { NextFieldArrow } from "./field-selector";
import { CursorMotionTracker } from "./cursor-motion";
import { createMarkSolidGeometry, getDefaultMarkSolid } from "./mark-solid";
import {
  ACCENT_FALLBACK,
  FrostBuffer,
  PLEXUS_LIFE_HOPS,
  PLEXUS_PULSE_HOPS,
  PLEXUS_SLOTS,
  approachFactor,
  attachPlexusAttribute,
  createHighlightMaterial,
  meshAdjacency,
  nearestVertex,
  planarUv,
  plexusDistances,
  plexusFade,
  writePlexusSlot,
  type MeshAdjacency,
} from "./ripple-material";
import { PLEXUS_HOP_MS } from "@/lib/plexus-front";
import {
  createCursorVelocity,
  cursorVelocity,
  splatRadius,
} from "@/lib/splat-field";
import { HERO_CAMERA_DIRECTION, HERO_CAMERA_FOV, HERO_CAMERA_POSITION, heroCameraDistanceForAspect, heroTargetForAspect } from "./framing";
import {
  FIELD_SCALE_TAU,
  fieldScale,
  useOvertureScroll,
} from "./overture-scroll";
import {
  reached,
  useOvertureChoreography,
} from "./overture-choreography";
import { OvertureCurtain } from "./overture-curtain";

// Pointer position and actual screen movement are tracked separately.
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
/** Idle propagation needed for 0.985^n to become visually negligible. */
export const FROST_IDLE_STEPS = 640;

export interface FrostActivity {
  readonly live: boolean;
  readonly idleSteps: number;
}

export interface FrostFramePlan {
  readonly step: boolean;
  readonly clearAfter: boolean;
  readonly next: FrostActivity;
}

/** Plans one buffer frame without coupling the lifecycle rule to WebGL. */
export function planFrostFrame(
  state: FrostActivity,
  emitting: boolean,
): FrostFramePlan {
  if (emitting) {
    return {
      step: true,
      clearAfter: false,
      next: { live: true, idleSteps: 0 },
    };
  }
  if (!state.live) {
    return { step: false, clearAfter: false, next: state };
  }

  const idleSteps = state.idleSteps + 1;
  const clearAfter = idleSteps >= FROST_IDLE_STEPS;
  return {
    step: true,
    clearAfter,
    next: clearAfter
      ? { live: false, idleSteps: 0 }
      : { live: true, idleSteps },
  };
}
/** Tempo até a rotação automática voltar depois de soltar o objeto. */
const AUTOROTATE_RESUME_MS = 2000;

/* ═══════════════════════════════════════════════════════════════════════════
   Dado real — lido do JSON, nunca digitado

   As leituras vivem em `./readouts` para poderem ser testadas sem montar a cena
   3D — é lá que fica travado que a fração de células ativas sai da máscara
   renderizada, e não do campo `active_fraction` do JSON. Elas são derivadas do
   campo SELECIONADO: trocar de campo troca extensão, relevo, espessura e
   percentual de células ativas. Nenhum número sobrevive à troca.
   ═══════════════════════════════════════════════════════════════════════════ */

/** Constante de tempo da fusão que entra o campo novo, em segundos. */
const FIELD_SWAP_TAU = 0.16;
/** Escala de onde o campo novo cresce ao entrar. */
const FIELD_SWAP_FROM = 0.88;
/**
 * Constante de tempo da emergência do campo na abertura, em segundos.
 *
 * Bem mais longa que a da troca de campo: a etapa (c) é o clima do filme, e
 * 0,42 s é o que faz o campo "crescer" em vez de "aparecer".
 */
const EMERGE_TAU = 0.42;
/**
 * Escala de onde o campo emerge na etapa (c).
 *
 * 0,28 da largura final ≈ 195 px a 1440×900, que é o tamanho da silhueta
 * pintada dentro de um `<Mark size={220} />`. É o que faz a marca dissolver
 * exatamente onde o campo nasce — "o ícone É a silhueta do campo".
 */
const EMERGE_FROM = 0.28;

/**
 * Velocidade do giro da abertura, em radianos por segundo.
 *
 * Bem mais rápida que a rotação automática do `OrbitControls` (0,35 de
 * `autoRotateSpeed` ≈ 0,037 rad/s): na abertura o objeto está pequeno e girando
 * é como ele se apresenta como sólido. Ela decai a zero durante a emergência,
 * e a câmera assume o giro lento no fim — é o que evita um degrau de
 * velocidade na passagem.
 */
const OVERTURE_SPIN = 0.55;
/** Constante de tempo da frenagem do giro da abertura, em segundos. */
const SPIN_BRAKE_TAU = 0.55;
/** Constante de tempo da entrada da marca sólida, em segundos. */
const MARK_ENTRY_TAU = 0.3;

/**
 * Cruzamento das opacidades entre a marca e o campo, em função do progresso da
 * emergência. Escalonado de propósito: com fusão linear os dois ficariam a meia
 * opacidade ao mesmo tempo, e dois sólidos translúcidos sobrepostos leem como
 * borrão, não como transformação.
 */
export function markFade(progress: number): number {
  const t = Math.min(1, Math.max(0, progress / 0.7));
  return 1 - t * t * (3 - 2 * t);
}

export function fieldFade(progress: number): number {
  const t = Math.min(1, Math.max(0, (progress - 0.3) / 0.7));
  return t * t * (3 - 2 * t);
}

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
      // Three r175 requires WebGL2; a WebGL1-only device uses the HTML fallback.
      const context = probe.getContext("webgl2");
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

function ReservoirMesh({
  grid,
  reducedMotion,
  revealRef,
}: {
  grid: HeroGrid;
  reducedMotion: boolean;
  /**
   * Progresso da emergência, integrado UMA vez pelo `FieldGroup` e lido aqui.
   *
   * Compartilhar a integração, em vez de cada malha integrar a sua, é o que
   * garante que a marca desaparece exatamente na medida em que o campo
   * aparece. Duas integrações com a mesma constante de tempo divergem no
   * primeiro quadro em que uma delas perde o passo, e a fusão vira um vão.
   */
  revealRef: RefObject<number>;
}) {
  const meshRef = useRef<Mesh>(null);

  // Recalculado a cada troca de campo. O gerador já era genérico no dado — a
  // única coisa que muda é a grade que entra.
  //
  // O buffer do rastro nasce aqui junto com o material, e morre com ele: trocar
  // de campo desmonta a malha (o `key` no elemento) e com ela o buffer, então a
  // mancha do campo anterior não sobrevive à seta. A adjacência do plexus NÃO
  // nasce aqui — ela é cara e só serve se o ponteiro chegar a tocar o objeto,
  // então é construída no primeiro contato e guardada em cache por campo.
  const { geometry, material, uniforms, frost, plexus, positions, boundsMin, boundsSize } =
    useMemo(() => {
      const mesh = buildVolveMesh(grid, HERO_VOLVE_MESH_OPTIONS);
      const geo = createVolveGeometry(mesh);
      const attribute = attachPlexusAttribute(geo);
      const { material: mat, uniforms: uni } = createHighlightMaterial();
      mat.depthWrite = false;
      mat.opacity = 0;
      mat.visible = false;

      const min = new Vector3(...mesh.bounds.min);
      const size = new Vector3(
        Math.max(mesh.bounds.max[0] - mesh.bounds.min[0], 1e-6),
        Math.max(mesh.bounds.max[1] - mesh.bounds.min[1], 1e-6),
        Math.max(mesh.bounds.max[2] - mesh.bounds.min[2], 1e-6),
      );
      uni.uBoundsMin.value.copy(min);
      uni.uBoundsSize.value.copy(size);

      const buffer = new FrostBuffer();
      uni.uFrostTexel.value.copy(buffer.texel);

      return {
        geometry: geo,
        material: mat,
        uniforms: uni,
        frost: buffer,
        plexus: attribute,
        positions: mesh.positions,
        boundsMin: min,
        boundsSize: size,
      };
    }, [grid]);

  /* Fusão de entrada do campo novo.
   *
   * `0` a cada troca, sobe até 1. Move `opacity` e `scale` — as duas
   * propriedades que a regra 5 do DESIGN.md permite, escritas no equivalente
   * 3D delas. Sem isso a troca é um corte seco: o campo antigo some e o novo
   * aparece no mesmo quadro, com tamanhos e silhuetas diferentes.
   *
   * `useRef` e não `useState`: quem consome é o `useFrame`. E o valor inicial
   * é escrito aqui, no corpo do render, porque o `useMemo` acima já rodou —
   * fazê-lo num efeito deixaria um quadro com o campo novo em opacidade cheia,
   * que é exatamente o corte que se quer evitar. */
  const swapRef = useRef(0);
  const swapKeyRef = useRef(geometry);
  if (swapKeyRef.current !== geometry) {
    swapKeyRef.current = geometry;
    swapRef.current = 0;
  }

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
      frost.dispose();
    },
    [geometry, material, frost],
  );

  /** Último ponto de contato do ponteiro, em espaço LOCAL da malha. */
  const targetRef = useRef(new Vector3());
  /** Alvo de presença: 1 com o ponteiro sobre o objeto, 0 fora dele. */
  const presenceTargetRef = useRef(0);

  /**
   * O estado do rastro entre quadros.
   *
   * `prev`/`curr` são as duas pontas do SEGMENTO que o splat pinta — é o que
   * faz um cursor rápido deixar um traço contínuo em vez de bolinhas soltas.
   * `moved` acumula o deslocamento em UV entre quadros: a velocidade do bundle
   * tem um portão de 15 ms, e somar aqui garante que nenhum movimento se perca
   * quando o navegador entrega vários eventos de ponteiro no mesmo quadro.
   */
  const hoverRef = useRef({
    u: 0.5,
    v: 0.5,
    prevU: 0.5,
    prevV: 0.5,
    moved: 0,
    seeded: false,
  });
  const velocityRef = useRef(createCursorVelocity());
  const pointerMotionRef = useRef(new CursorMotionTracker());
  /** Verdadeiro enquanto o buffer ainda tem mancha para apagar. */
  const frostLiveRef = useRef(false);
  /** Passadas de decaimento desde a última emissão física. */
  const frostIdleStepsRef = useRef(0);

  /** Adjacência da malha, construída no primeiro contato e guardada em cache. */
  const adjacencyRef = useRef<MeshAdjacency | null>(null);
  const ensureAdjacency = useCallback((): MeshAdjacency => {
    const cached = adjacencyRef.current;
    if (cached) return cached;
    const built = meshAdjacency(grid.name, positions);
    adjacencyRef.current = built;
    return built;
  }, [grid.name, positions]);

  /** Estado dos pulsos do plexus: qual lugar recebe o próximo, e desde quando. */
  const pulseRef = useRef({ slot: 0, sinceMs: Number.POSITIVE_INFINITY });

  // Troca de campo: a malha é remontada pelo `key`, então estes refs já nascem
  // limpos. O que NÃO nasce limpo é o cache da adjacência, que é global de
  // propósito — voltar ao campo anterior não paga a solda de novo.
  useEffect(() => {
    adjacencyRef.current = null;
    pulseRef.current = { slot: 0, sinceMs: Number.POSITIVE_INFINITY };
    hoverRef.current = { u: 0.5, v: 0.5, prevU: 0.5, prevV: 0.5, moved: 0, seeded: false };
    velocityRef.current = createCursorVelocity();
    frostLiveRef.current = false;
    frostIdleStepsRef.current = 0;
    uniforms.uPlexusAge.value.set(PLEXUS_LIFE_HOPS + 1, PLEXUS_LIFE_HOPS + 1);
    uniforms.uPlexusFade.value.set(0, 0);
  }, [grid, uniforms]);

  useFrame((state, delta) => {
    /* ── Fusão de entrada, antes de tudo: ela roda mesmo com o realce
     *    apagado, senão o campo novo ficaria invisível até o ponteiro passar
     *    por cima dele. */
    const passo = Math.min(delta, MAX_STEP_SECONDS);
    if (swapRef.current < 1) {
      swapRef.current = reducedMotion
        ? 1
        : Math.min(
            1,
            swapRef.current +
              (1 - swapRef.current) * approachFactor(passo, FIELD_SWAP_TAU),
          );
      // Abaixo deste resto a diferença não é mais visível em 8 bits.
      if (swapRef.current > 0.999) swapRef.current = 1;
      const mesh = meshRef.current;
      if (mesh) {
        mesh.scale.setScalar(
          FIELD_SWAP_FROM + (1 - FIELD_SWAP_FROM) * swapRef.current,
        );
      }
    }

    // A opacidade é o produto das duas fusões: a da troca de campo e a da
    // emergência. Escrita todo quadro porque `revealRef` é de outro dono.
    material.opacity = swapRef.current * fieldFade(revealRef.current);
    material.visible = material.opacity > PRESENCE_EPSILON;
    material.depthWrite = material.opacity > 0.995;
    // Replayed hits track orbit but cannot create physical pointer movement.
    if (hoverRef.current.seeded && presenceTargetRef.current > 0) {
      meshRef.current?.updateMatrixWorld();
      state.events.update?.();
    }

    const target = presenceTargetRef.current;
    const presence = uniforms.uPresence.value;

    // Nada a integrar: efeito apagado, ponteiro fora e buffer já limpo. Sai
    // antes de mexer em uniform algum, para não marcar o material como sujo.
    if (target === 0 && presence < PRESENCE_EPSILON && !frostLiveRef.current) {
      if (presence !== 0) uniforms.uPresence.value = 0;
      return;
    }

    /* ── Presença: entra rápido, sai devagar. É ela que faz a SAÍDA ser
     *    fusão e não corte — da presença cheia a 2 % leva ~1 s. */
    const tau = target > presence ? PRESENCE_IN_TAU : PRESENCE_OUT_TAU;
    const nextPresence =
      presence + (target - presence) * approachFactor(passo, tau);
    uniforms.uPresence.value =
      target === 0 && nextPresence < PRESENCE_EPSILON ? 0 : nextPresence;

    /* `prefers-reduced-motion`: sem propagação e sem rastro. O buffer fica
     *  zerado — e como toda a perturbação de normal é proporcional ao que está
     *  no buffer, ela vira exatamente nada — e as frentes do plexus não
     *  avançam. Sobra o traço estático das arestas, que é o que a spec permite. */
    if (reducedMotion) {
      pointerMotionRef.current.consume();
      hoverRef.current.moved = 0;
      uniforms.uPlexusFade.value.set(0, 0);
      if (frostLiveRef.current) {
        frost.clear(state.gl);
      }
      frostLiveRef.current = false;
      frostIdleStepsRef.current = 0;
      return;
    }

    const dtMs = passo * 1000;
    const physicallyMoved = pointerMotionRef.current.consume();
    const hover = hoverRef.current;

    /* ── 1. O buffer do rastro ────────────────────────────────────────
     *    Uma passada de quad por quadro, e só. A velocidade é a do bundle
     *    (`splat-field.ts`), o raio sai dela, e o splat pinta o SEGMENTO entre
     *    a UV do quadro anterior e a deste. */
    const velocity = cursorVelocity(velocityRef.current, hover.moved, dtMs);
    velocityRef.current = velocity;
    hover.moved = 0;

    // Fora do objeto o cursor não pinta: o raio vai a zero e a mancha apaga
    // sozinha, pelo decaimento de 0,985 que o próprio shader aplica.
    const radius = physicallyMoved && target === 1 && hover.seeded ? splatRadius(velocity.value) : 0;

    const frostPlan = planFrostFrame(
      { live: frostLiveRef.current, idleSteps: frostIdleStepsRef.current },
      radius > 0,
    );
    if (frostPlan.step) {
      const texture = frost.step(state.gl, {
        prev: { u: hover.prevU, v: hover.prevV },
        curr: { u: hover.u, v: hover.v },
        radius,
      });
      if (texture) {
        uniforms.uFrost.value = texture;
        if (frostPlan.clearAfter) frost.clear(state.gl);
        frostLiveRef.current = frostPlan.next.live;
        frostIdleStepsRef.current = frostPlan.next.idleSteps;
      }
    }

    // Keep the segment anchored while sleeping, so the next emission cannot
    // bridge from the last point that happened to run a buffer pass.
    hover.prevU = hover.u;
    hover.prevV = hover.v;

    if (uniforms.uPresence.value === 0 && frostLiveRef.current) {
      frost.clear(state.gl);
      frostLiveRef.current = false;
      frostIdleStepsRef.current = 0;
    }

    /* ── 2. As frentes do plexus ──────────────────────────────────────
     *    Um pulso novo a cada PLEXUS_PULSE_HOPS saltos, com origem no vértice
     *    mais próximo do hit. Escrever o atributo custa uma passada sobre a
     *    malha, e acontece só no quadro do nascimento — nos outros o tempo
     *    anda no uniform. */
    const pulse = pulseRef.current;
    if (target === 1 && hover.seeded) {
      pulse.sinceMs += dtMs;
      if (physicallyMoved && pulse.sinceMs >= PLEXUS_PULSE_HOPS * PLEXUS_HOP_MS) {
        const adjacency = ensureAdjacency();
        const origin = nearestVertex(
          adjacency.points,
          targetRef.current.x,
          targetRef.current.y,
          targetRef.current.z,
        );
        if (origin >= 0) {
          writePlexusSlot(
            plexus,
            pulse.slot,
            adjacency.weld,
            // Keep the same surface reach after visual edge subdivision.
            plexusDistances(adjacency.graph, origin).map(
              (hops) => hops / HERO_VOLVE_MESH_OPTIONS.edgeSubdivisions,
            ),
          );
          if (pulse.slot === 0) uniforms.uPlexusAge.value.x = 0;
          else uniforms.uPlexusAge.value.y = 0;
          pulse.slot = (pulse.slot + 1) % PLEXUS_SLOTS;
          pulse.sinceMs = 0;
        }
      }
    }

    const ages = uniforms.uPlexusAge.value;
    const ceiling = PLEXUS_LIFE_HOPS + 1;
    const hops = dtMs / PLEXUS_HOP_MS;
    ages.set(
      Math.min(ages.x + hops, ceiling),
      Math.min(ages.y + hops, ceiling),
    );
    uniforms.uPlexusFade.value.set(plexusFade(ages.x), plexusFade(ages.y));
  });

  const handlePointerMove = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      const mesh = meshRef.current;
      if (!mesh) return;

      /* `firstHitOnly`: o material é `DoubleSide` e o sólido é fechado, então o
         raio atravessa e o raycaster devolve a face da frente E a de trás.
         `event.intersections` chega ordenado por distância, e só a primeira é o
         ponto que o usuário vê sob o cursor. Sem isto a UV oscilaria entre o
         topo e a base, e o segmento do splat riscaria a malha inteira. */
      const hit = event.intersections.length > 0 ? event.intersections[0] : event;
      const physicallyMoved = pointerMotionRef.current.sample(event.nativeEvent.clientX, event.nativeEvent.clientY, !reducedMotion);

      // `hit.point` chega em espaço de MUNDO; a UV planar é derivada dos
      // limites LOCAIS da malha. Sem esta conversão o rastro nasce fora do lugar.
      mesh.worldToLocal(targetRef.current.copy(hit.point));

      const { u, v } = planarUv(
        targetRef.current.x,
        targetRef.current.z,
        boundsMin.x,
        boundsMin.z,
        boundsSize.x,
        boundsSize.z,
      );

      const hover = hoverRef.current;
      if (!hover.seeded || presenceTargetRef.current === 0) {
        // Primeiro contato, ou volta depois de sair: ancorar as duas pontas do
        // segmento no ponto. Senão o splat riscaria uma linha da última posição
        // conhecida até aqui — que é justamente o "propaga numa distância muito
        // longa de uma vez" que o dono rejeitou na primeira rodada.
        hover.seeded = true;
        hover.prevU = u;
        hover.prevV = v;
        hover.moved = 0;
      } else if (physicallyMoved && !reducedMotion) {
        hover.moved += Math.hypot(u - hover.u, v - hover.v);
      } else if (!pointerMotionRef.current.hasPendingMovement()) {
        // A stationary raycast follows the rotated surface without drawing a stroke.
        hover.prevU = u;
        hover.prevV = v;
      }
      hover.u = u;
      hover.v = v;

      presenceTargetRef.current = 1;
    },
    [boundsMin, boundsSize, reducedMotion],
  );

  const handlePointerOut = useCallback(() => {
    presenceTargetRef.current = 0;
    pointerMotionRef.current.reset();
    hoverRef.current.seeded = false;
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
/**
 * A marca como sólido em cena — a etapa (a)/(b) da coreografia.
 *
 * Mesmo material do campo, mesma normalização, mesmo lugar: a marca e o
 * reservatório são dois estados de um objeto, não dois objetos. Ela é
 * desmontada assim que a coreografia termina, porque nada limpa geometria e
 * material sozinho quando o `<Canvas>` nunca desmonta (DESIGN.md §7.1).
 */
function MarkSolidMesh({
  reducedMotion,
  revealRef,
}: {
  reducedMotion: boolean;
  revealRef: RefObject<number>;
}) {
  const meshRef = useRef<Mesh>(null);

  const { geometry, material } = useMemo(() => {
    const solido = getDefaultMarkSolid();
    const { material: mat } = createHighlightMaterial();
    // Both surfaces participate in the crossfade. Neither may claim the depth
    // buffer while transparent, or the invisible field hides this solid.
    mat.depthWrite = false;
    return { geometry: createMarkSolidGeometry(solido), material: mat };
  }, []);

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  /** Entrada da marca: ela não aparece pronta, ela acende. */
  const entryRef = useRef(reducedMotion ? 1 : 0);

  useFrame((_state, delta) => {
    const passo = Math.min(delta, MAX_STEP_SECONDS);
    if (entryRef.current < 1) {
      entryRef.current = reducedMotion
        ? 1
        : Math.min(
            1,
            entryRef.current + (1 - entryRef.current) * approachFactor(passo, MARK_ENTRY_TAU),
          );
      if (entryRef.current > 0.999) entryRef.current = 1;
    }
    material.opacity = entryRef.current * markFade(revealRef.current);
    // Before emergence the mark is the only solid and needs normal depth
    // occlusion. Turn writes off as soon as the field begins to crossfade.
    material.depthWrite = revealRef.current < 0.01 && material.opacity > PRESENCE_EPSILON;
  });

  return <mesh ref={meshRef} geometry={geometry} material={material} />;
}

/**
 * O grupo que carrega a abertura inteira.
 *
 * Duas camadas de `<group>`, e a separação importa:
 *
 * - a de fora leva o **encolhimento da rolagem** (entrada na plataforma);
 * - a de dentro leva a **escala da emergência e o giro da abertura**, comuns à
 *   marca e ao campo. Ser comum é o ponto: os dois crescem juntos, no mesmo
 *   eixo, e por isso a troca entre eles não tem salto de tamanho nem de
 *   orientação — é um objeto trocando de malha, que é o que a rodada de
 *   conserto pediu.
 *
 * O progresso da emergência é integrado **aqui, uma vez**, com prioridade
 * negativa no `useFrame` para rodar antes das malhas: elas leem o valor do
 * mesmo quadro, não do anterior.
 *
 * Nada disso mexe no alcance do realce: o shader compara `position`, que é
 * coordenada local do vértice, e escala de pai se desfaz nas duas pontas de
 * `worldToLocal`.
 */
function FieldGroup({
  progressRef,
  revealRef,
  revealTarget,
  spinning,
  reducedMotion,
  children,
}: {
  progressRef: RefObject<number>;
  revealRef: RefObject<number>;
  revealTarget: number;
  spinning: boolean;
  reducedMotion: boolean;
  children: ReactNode;
}) {
  const scrollRef = useRef<Group>(null);
  const spinRef = useRef<Group>(null);
  /** Escala aplicada, que persegue a escala-alvo da rolagem. */
  const appliedRef = useRef(1);
  /** Velocidade angular corrente da abertura, em rad/s. */
  const spinSpeedRef = useRef(reducedMotion || !spinning ? 0 : OVERTURE_SPIN);

  useFrame((_state, delta) => {
    const passo = Math.min(delta, MAX_STEP_SECONDS);

    /* 1. Emergência — integrada uma vez, lida pelas duas malhas. */
    if (reducedMotion) {
      revealRef.current = revealTarget;
    } else {
      revealRef.current +=
        (revealTarget - revealRef.current) * approachFactor(passo, EMERGE_TAU);
      if (Math.abs(revealRef.current - revealTarget) < 1e-3) {
        revealRef.current = revealTarget;
      }
    }

    /* 2. Encolhimento da rolagem. */
    const scroll = scrollRef.current;
    if (scroll) {
      const target = fieldScale(progressRef.current);
      if (reducedMotion) {
        appliedRef.current = target;
      } else {
        // Integração exponencial independente da taxa de quadros. Ela existe
        // porque a roda entrega degraus de dezenas de pixels: sem suavizar, o
        // campo pula de tamanho a cada clique da roda.
        appliedRef.current +=
          (target - appliedRef.current) * approachFactor(passo, FIELD_SCALE_TAU);
      }
      scroll.scale.setScalar(appliedRef.current);
    }

    /* 3. Escala da emergência e giro, comuns aos dois sólidos. */
    const spin = spinRef.current;
    if (spin) {
      spin.scale.setScalar(EMERGE_FROM + (1 - EMERGE_FROM) * revealRef.current);

      const alvo = spinning && !reducedMotion ? OVERTURE_SPIN : 0;
      spinSpeedRef.current +=
        (alvo - spinSpeedRef.current) * approachFactor(passo, SPIN_BRAKE_TAU);
      // Freia até parar em vez de cortar: a rotação automática da câmera
      // assume no fim, e um degrau de velocidade aqui apareceria como um
      // tranco no exato quadro em que o campo termina de aparecer.
      if (Math.abs(spinSpeedRef.current) > 1e-4) {
        spin.rotation.y += spinSpeedRef.current * passo;
      }
    }
  }, -1);

  return (
    <group ref={scrollRef}>
      <group ref={spinRef}>{children}</group>
    </group>
  );
}

/** Keeps the field inside the viewport without changing mesh-local scale. */
function ResponsiveHeroControls({
  autoRotate,
  onDragStart,
  onDragEnd,
}: {
  autoRotate: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const { camera, size } = useThree();
  const aspect = size?.height > 0 ? size.width / size.height : 1;
  const target = useMemo(() => heroTargetForAspect(aspect), [aspect]);
  const initializedRef = useRef(false);
  const previousTargetRef = useRef<readonly [number, number, number]>(target);

  useLayoutEffect(() => {
    const distance = heroCameraDistanceForAspect(aspect);
    const previousTarget = previousTargetRef.current;
    const fromTarget = initializedRef.current
      ? [
          camera.position.x - previousTarget[0],
          camera.position.y - previousTarget[1],
          camera.position.z - previousTarget[2],
        ]
      : HERO_CAMERA_DIRECTION;
    const length = Math.hypot(fromTarget[0], fromTarget[1], fromTarget[2]) || 1;
    camera.position.set(
      (fromTarget[0] / length) * distance + target[0],
      (fromTarget[1] / length) * distance + target[1],
      (fromTarget[2] / length) * distance + target[2],
    );
    camera.lookAt(target[0], target[1], target[2]);
    camera.updateProjectionMatrix?.();
    initializedRef.current = true;
    previousTargetRef.current = target;
  }, [aspect, camera, target]);

  return (
    <OrbitControls
      target={target}
      enableZoom={false}
      enablePan={false}
      autoRotate={autoRotate}
      autoRotateSpeed={0.35}
      enableDamping
      dampingFactor={0.08}
      onStart={onDragStart}
      onEnd={onDragEnd}
    />
  );
}

function Scene({
  grid,
  autoRotate,
  reducedMotion,
  progressRef,
  revealRef,
  revealTarget,
  showMark,
  onDragStart,
  onDragEnd,
  onFirstFrame,
}: {
  grid: HeroGrid;
  autoRotate: boolean;
  reducedMotion: boolean;
  revealTarget: number;
  /** A marca sólida está em cena? Falso a partir do fim da coreografia. */
  showMark: boolean;
  progressRef: RefObject<number>;
  revealRef: RefObject<number>;
  onDragStart: () => void;
  onDragEnd: () => void;
  onFirstFrame: () => void;
}) {
  const firstFrameRef = useRef(false);
  useFrame(() => {
    if (!firstFrameRef.current) {
      firstFrameRef.current = true;
      onFirstFrame();
    }
  }, -2);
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

      <FieldGroup
        progressRef={progressRef}
        revealRef={revealRef}
        revealTarget={revealTarget}
        spinning={showMark}
        reducedMotion={reducedMotion}
      >
        {showMark ? (
          <MarkSolidMesh reducedMotion={reducedMotion} revealRef={revealRef} />
        ) : null}
        {/* `key` no campo: a troca desmonta a malha antiga e monta a nova, o
            que garante que `useEffect` de descarte rode e que o realce não
            herde o centro do campo anterior. Sem ele o React reaproveitaria a
            instância e a geometria velha vazaria — e ela não é coletada pelo
            GC (regra 7.1 do DESIGN.md). */}
        <ReservoirMesh
          key={grid.name}
          grid={grid}
          reducedMotion={reducedMotion}
          revealRef={revealRef}
        />
      </FieldGroup>

      <ResponsiveHeroControls autoRotate={autoRotate} onDragStart={onDragStart} onDragEnd={onDragEnd} />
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
      Enter the platform
    </Link>
  );
}

/**
 * Crédito, licença e fonte do campo EM CENA.
 *
 * Trocar de campo troca os três: cada grade tem dono e licença diferentes
 * (Equinor, NAM/TNO, SINTEF, UNICAMP/CEPETRO), e deixar o crédito de Volve sob
 * a malha de Groningen seria atribuição errada, não só um texto desatualizado.
 */
function Attribution({ grid }: { grid: HeroGrid }) {
  return (
    <MicroLabel className="pointer-events-auto block max-w-[46ch] break-words leading-normal">
      {grid.credit} · {grid.license} ·{" "}
      <a
        href={grid.source_url}
        target="_blank"
        rel="noreferrer noopener"
        className="underline decoration-dotted underline-offset-2 hover:text-accent focus-visible:text-accent"
      >
        {grid.source_url}
      </a>
    </MicroLabel>
  );
}

function Readouts({ grid }: { grid: HeroGrid }) {
  // Derivadas do campo em cena. `useMemo` porque a varredura da máscara ativa
  // roda sobre milhares de células e o herói re-renderiza a cada troca de
  // estado (zoom, rotação automática, abertura).
  const rows = useMemo(() => buildReadouts(grid), [grid]);
  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-4 sm:flex sm:flex-row sm:items-end sm:gap-8">
      {rows.map((row) => (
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

/**
 * Sobrancelha do título.
 *
 * Era "Reservatório · Mar do Norte", digitado. Com cinco campos selecionáveis
 * isso vira mentira em três deles (Groningen é terra firme nos Países Baixos,
 * Namorado é a Bacia de Campos, Norne é o Mar da Noruega) — e não há campo de
 * região nas grades para derivar o certo. O rótulo passa a dizer só o que vale
 * para todos e é verificável: a malha é real. A procedência específica de cada
 * campo continua na atribuição, que já vem do JSON.
 */
const EYEBROW = "Reservoir · real grid";

const LEAD_STYLE = {
  fontSize: "var(--text-md)",
  lineHeight: "var(--leading-normal)",
  marginTop: "var(--space-4)",
} as const;

/** Estado honesto quando não há WebGL: os mesmos números, sem a cena. */
function NoWebGLFallback({ grid }: { grid: HeroGrid }) {
  return (
    <div
      className="flex h-full w-full flex-col justify-center gap-8"
      style={{ padding: "var(--space-8)" }}
    >
      <div>
        <MicroLabel>{EYEBROW}</MicroLabel>
        <HudText as="h1" className="block font-medium" style={TITLE_STYLE}>
          {grid.name}
        </HudText>
        <HudText
          as="p"
          tone="secondary"
          className="block max-w-[52ch]"
          style={LEAD_STYLE}
        >
          This device did not provide a WebGL context, so the 3D scene cannot be
          shown. The reservoir readouts remain available and you can still enter
          the platform.
        </HudText>
      </div>
      <Readouts grid={grid} />
      <div>
        <EnterButton />
      </div>
      <Attribution grid={grid} />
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
  const [sceneReady, setSceneReady] = useState(false);
  const [showColdFallback, setShowColdFallback] = useState(true);
  const [fadeColdFallback, setFadeColdFallback] = useState(false);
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

  /* ── Coreografia da abertura ─────────────────────────────────────────
   * Etapas (a) marca, (b) nome, (c) a marca dissolve e o campo emerge,
   * (d) campo completo com rotação automática. Com movimento reduzido, e
   * quando o palco já não está na abertura (o usuário chegou rolado, ou já
   * entrou na plataforma), ela é pulada inteira. */
  /* Por que `skip` NÃO é `overture !== "opening"` lido direto:
   *
   * quem declara `opening` é a rota, num efeito de layout — e efeitos de
   * layout do FILHO rodam ANTES dos do pai. No primeiro commit do herói a
   * store ainda diz `"platform"`, que é o valor inicial dela, não um fato
   * sobre o usuário. Ler isso direto pulava a coreografia inteira, sempre:
   * medido no navegador, a cortina nunca chegava a montar.
   *
   * O que importa é a TRANSIÇÃO de volta: só depois de ter visto `"opening"`
   * é que um `"platform"` significa "o usuário rolou e quer a plataforma". */
  const [skipOverture, setSkipOverture] = useState(false);
  const viuAberturaRef = useRef(false);

  useEffect(() => {
    if (overture === "opening") {
      viuAberturaRef.current = true;
      return;
    }
    if (viuAberturaRef.current) setSkipOverture(true);
  }, [overture]);

  // E quem chega com a página já rolada (voltar do navegador, âncora, restauro
  // de rolagem) não pode receber o filme por cima do conteúdo.
  useEffect(() => {
    const container = scrollRef?.current;
    if (container && container.scrollTop > 0) setSkipOverture(true);
  }, [scrollRef]);

  const { phase, skipToEnd } = useOvertureChoreography({
    reducedMotion,
    skip: skipOverture,
    ready: webglSupported === false || sceneReady,
  });
  const campoEmCena = reached(phase, "emerge");
  const finalizado = reached(phase, "done");

  /* ── Campo em cena ───────────────────────────────────────────────── */
  const [fieldId, setFieldId] = useState<HeroFieldId>(DEFAULT_HERO_FIELD);
  const field = heroField(fieldId);

  /** Avança ciclicamente para o próximo campo real. */
  const proximoCampo = useCallback(() => {
    setFieldId((atual) => nextFieldId(atual));
  }, []);

  /* ── Campo em cena: o progresso da emergência ────────────────────────
   * Vive aqui, e não dentro da cena, porque quem sabe se a coreografia já
   * passou da etapa (c) é o herói. Começa em 1 quando a abertura foi pulada
   * (movimento reduzido, ou entrada já na plataforma), senão o campo cresceria
   * do tamanho do ícone a cada carga com `prefers-reduced-motion`. */
  const revealRef = useRef(campoEmCena ? 1 : 0);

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

  const handleFirstSceneFrame = useCallback(() => {
    setFadeColdFallback(true);
    window.setTimeout(() => setShowColdFallback(false), 220);
  }, []);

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
    <div className="reservoir-hero-layout relative h-full w-full overflow-hidden bg-black" data-ready={finalizado}>
      {/* Cena */}
      <div
        className="reservoir-hero-scene absolute inset-0"
        /* Quem já mexeu no ponteiro decidiu que quer o produto, não o filme.
           `onPointerDownCapture` para que o salto aconteça mesmo quando o
           `OrbitControls` consome o evento no canvas. Não há manipulador de
           roda em lugar nenhum: a roda é da página. */
        onPointerDownCapture={skipToEnd}
      >
        {webglSupported === false ? (
          <NoWebGLFallback grid={field.grid} />
        ) : webglSupported === true ? (
          <Canvas
            camera={{ position: HERO_CAMERA_POSITION, fov: HERO_CAMERA_FOV }}
            dpr={[1, 2]}
            gl={{ antialias: true, alpha: true }}
            onCreated={() => setSceneReady(true)}
          >
            <Scene
              grid={field.grid}
              revealRef={revealRef}
              revealTarget={campoEmCena ? 1 : 0}
              showMark={!finalizado}
              autoRotate={autoRotate && !reducedMotion && finalizado}
              reducedMotion={reducedMotion}
              progressRef={progressRef}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onFirstFrame={handleFirstSceneFrame}
            />
          </Canvas>
        ) : null}
        {showColdFallback && webglSupported !== false ? (
          <div className={cn("pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-200", fadeColdFallback ? "opacity-0" : "opacity-100")} aria-hidden="true">
            {/* This lightweight three-layer SVG paints during the WebGL probe.
                Do not use the projected rotating solid here: constructing its
                cap mesh before first paint reintroduced the black cold frame. */}
            <Mark size={190} />
          </div>
        ) : null}
      </div>

      {/* A cortina da abertura: marca, nome, e a saída de cena dos dois.
          Montada só enquanto a coreografia corre — é o que garante que existe
          UM `<h1>` de cada vez ("Poro3D" agora, o nome do campo depois). */}
      {webglSupported !== false && !finalizado ? (
        <OvertureCurtain phase={phase} />
      ) : null}

      {/* Sobreposições — não capturam o ponteiro, exceto onde é preciso */}
      {webglSupported !== false ? (
        <div
          data-testid="hero-overlays"
          className={cn(
            "pointer-events-none absolute inset-0 flex flex-col justify-between",
            "transition-opacity duration-[600ms] ease-[var(--ease-out-instrument)]",
            // Par do `motion-reduce:hidden` da cortina: com movimento
            // reduzido as sobreposições entram opacas desde o primeiro pixel,
            // e não depois que a hidratação descobre a preferência.
            "motion-reduce:transition-none motion-reduce:opacity-100",
            finalizado ? "visible opacity-100" : "invisible opacity-0 motion-reduce:visible",
          )}
          /* CSS visibility keeps controls accessible in reduced motion before hydration. */
          style={{ padding: "var(--space-8)" }}
        >
          <header className="reservoir-hero-copy max-w-[46ch]">
            <MicroLabel>{EYEBROW}</MicroLabel>
            <HudText as="h1" className="block font-medium" style={TITLE_STYLE}>
              {field.grid.name}
            </HudText>
            <HudText as="p" tone="secondary" className="block" style={LEAD_STYLE}>
              A real reservoir grid, shaped by its active-cell mask. Color maps
              top structural elevation with Turbo; the surface facets respond to the cursor.
            </HudText>
            <p className="mt-4 text-[length:var(--text-sm)] leading-relaxed text-secondary">
              By Luís Gustavo Picolo
              <span className="mt-1 block max-w-[42ch] font-mono text-[length:var(--text-xs)] text-tertiary">
                MBA project · Software Engineering and Data Science &amp; Analytics · USP/ESALQ
              </span>
            </p>

            <div
              className="flex flex-wrap items-center gap-4"
              style={{ marginTop: "var(--space-8)" }}
            >
              <EnterButton />
              <MicroLabel className="text-disabled">
                move over the reservoir · drag to rotate
              </MicroLabel>
              <MicroLabel className="text-tertiary">
                vertical scale ×{HERO_VOLVE_MESH_OPTIONS.zExaggeration} · visual only
              </MicroLabel>
            </div>
          </header>

          <div className="reservoir-hero-readouts flex flex-wrap items-end justify-between gap-8">
            <Attribution grid={field.grid} />
            <Readouts grid={field.grid} />
          </div>

          {/* Uma seta só, na borda direita, no centro vertical. O seletor de
              cinco botões saiu: ele era uma lista de navegação encostada num
              objeto que já se apresenta sozinho, e competia com ele. */}
          <NextFieldArrow onClick={proximoCampo} />
        </div>
      ) : null}
    </div>
  );
}

export default ReservoirHero;
