"use client";

/**
 * Abertura da plataforma: o reservatório real de Volve como objeto 3D
 * interativo. O cursor deixa anéis de luz teal que se abrem pela superfície e
 * realçam as facetas por onde passam; arrastar gira o objeto; soltar devolve a
 * rotação automática depois de dois segundos.
 *
 * Todo número em tela vem de `volve.json`. Nenhum valor digitado.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, type ThreeEvent } from "@react-three/fiber";
import { Environment, Lightformer, OrbitControls } from "@react-three/drei";
import { Vector3, type Mesh } from "three";

import volve from "@/lib/reservoir-grids/volve.json";
import { ChannelReadout, HudText, MicroLabel } from "@/components/ui/hud";
import {
  buildVolveMesh,
  countActiveCells,
  createVolveGeometry,
} from "./volve-geometry";
import {
  ACCENT_FALLBACK,
  MAX_RIPPLES,
  createRippleMaterial,
} from "./ripple-material";

/* ═══════════════════════════════════════════════════════════════════════════
   Constantes de interação (spec §3)
   ═══════════════════════════════════════════════════════════════════════════ */

/** Intervalo mínimo entre dois ripples, em segundos. */
const RIPPLE_INTERVAL = 0.09;
/** Deslocamento mínimo do cursor, em unidades locais, para gerar outro ripple. */
const RIPPLE_MIN_STEP = 0.04;
/** Tempo até a rotação automática voltar depois de soltar o objeto. */
const AUTOROTATE_RESUME_MS = 2000;

/* ═══════════════════════════════════════════════════════════════════════════
   Dado real — lido do JSON, nunca digitado
   ═══════════════════════════════════════════════════════════════════════════ */

function ptBR(value: number, digits: number): string {
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/**
 * Contagem da máscara que de fato vira sólido: 931 de 2300 células, 40,5 %.
 *
 * O JSON traz `active_fraction: 0.365`, e por um tempo era esse o número em
 * tela — literal ao dado, mas mentindo sobre o objeto ao lado dele. Aquele
 * campo foi calculado sobre a grade 3D original (108×100×63); a máscara 2D
 * reamostrada que virou geometria tem outra proporção. Como a leitura fica
 * encostada no reservatório que descreve, ela passa a sair da própria máscara,
 * e o rótulo diz "células ativas" — não "fração ativa" — para não se confundir
 * com o campo do JSON. Continua sendo dado derivado, nunca digitado.
 */
const MASK = countActiveCells(volve);

const READOUTS = [
  {
    label: "Extensão",
    value: `${ptBR(volve.length_m, 0)} × ${ptBR(volve.width_m, 0)}`,
    unit: "m",
  },
  { label: "Relevo do topo", value: ptBR(volve.relief_m, 1), unit: "m" },
  {
    label: "Espessura média",
    value: ptBR(volve.mean_thickness_m, 1),
    unit: "m",
  },
  {
    label: "Células ativas",
    value: ptBR((MASK.activeCells / MASK.totalCells) * 100, 1),
    unit: "%",
  },
] as const;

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

function ReservoirMesh({ rippleEnabled }: { rippleEnabled: boolean }) {
  const meshRef = useRef<Mesh>(null);

  const { geometry, material, uniforms } = useMemo(() => {
    const mesh = buildVolveMesh(volve, { zExaggeration: 1 });
    const { material: mat, uniforms: uni } = createRippleMaterial();
    return { geometry: createVolveGeometry(mesh), material: mat, uniforms: uni };
  }, []);

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  /** Relógio da cena, espelhado fora do `useFrame` para o handler de ponteiro. */
  const elapsedRef = useRef(0);
  /** Cursor de escrita do buffer circular de 8 posições. */
  const writeRef = useRef(0);
  const lastEmitRef = useRef(Number.NEGATIVE_INFINITY);
  const lastPointRef = useRef(new Vector3(Infinity, Infinity, Infinity));
  const scratchRef = useRef(new Vector3());

  useFrame((state) => {
    elapsedRef.current = state.clock.elapsedTime;
    uniforms.uTime.value = elapsedRef.current;
  });

  const handlePointerMove = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      if (!rippleEnabled) return;
      const mesh = meshRef.current;
      if (!mesh) return;

      const now = elapsedRef.current;
      if (now - lastEmitRef.current < RIPPLE_INTERVAL) return;

      // `event.point` chega em espaço de MUNDO; o shader compara com
      // `position`, que é local. Sem esta conversão o anel nasce fora do lugar.
      const local = mesh.worldToLocal(scratchRef.current.copy(event.point));
      if (local.distanceTo(lastPointRef.current) < RIPPLE_MIN_STEP) return;

      const slot = (writeRef.current % MAX_RIPPLES) * 4;
      const ripples = uniforms.uRipples.value;
      ripples[slot] = local.x;
      ripples[slot + 1] = local.y;
      ripples[slot + 2] = local.z;
      ripples[slot + 3] = now;

      writeRef.current += 1;
      uniforms.uRippleCount.value = Math.min(writeRef.current, MAX_RIPPLES);
      lastEmitRef.current = now;
      lastPointRef.current.copy(local);
    },
    [rippleEnabled, uniforms],
  );

  return (
    <mesh
      ref={meshRef}
      geometry={geometry}
      material={material}
      onPointerMove={handlePointerMove}
    />
  );
}

function Scene({
  autoRotate,
  rippleEnabled,
  onDragStart,
  onDragEnd,
}: {
  autoRotate: boolean;
  rippleEnabled: boolean;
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

      <ReservoirMesh rippleEnabled={rippleEnabled} />

      <OrbitControls
        enableZoom={false}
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

export function ReservoirHero() {
  const reducedMotion = usePrefersReducedMotion();
  const webglSupported = useWebGLSupport();
  const [autoRotate, setAutoRotate] = useState(true);
  const resumeRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  // `prefers-reduced-motion`: malha estática, sem rotação e sem ondas.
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
            camera={{ position: [2.6, 1.8, 2.6], fov: 42 }}
            dpr={[1, 2]}
            gl={{ antialias: true, alpha: true }}
          >
            <Scene
              autoRotate={autoRotate && !reducedMotion}
              rippleEnabled={!reducedMotion}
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
