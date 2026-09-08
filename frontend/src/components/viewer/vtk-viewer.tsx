"use client";
import { meshFieldRange, type AnalyticalFrames } from '@/lib/analytical-frames';
import { surfaceEdges } from "@/lib/element-topology";

import { useEffect, useMemo, useRef } from "react";
import { useThree, useFrame } from "@react-three/fiber";
import {
  OrbitControls,
  Html,
  GizmoHelper,
  GizmoViewport,
} from "@react-three/drei";
import * as THREE from "three";
import { interpolateTurbo } from "d3-scale-chromatic";

/**
 * Cena 3D do campo — o que sobrou do antigo viewer autônomo.
 *
 * O componente `VtkViewer` (viewer completo, com o próprio `<Canvas>`, barra de
 * ferramentas, legenda e carregamento de malha) foi removido na Task 19 da Sala
 * de Controle: a Task 7 já havia extraído dele a `VtkScene`, e desde então
 * nenhuma rota o montava — o último referenciador era o reexport de
 * `src/modules/visualization-3d`, que morreu junto com a implementação
 * paralela. Com ele saíram os auxiliares que só ele usava (`CLIP_AXES`,
 * `TURBO_LEGEND_GRADIENT`, `fieldMinMax`, `fieldUnit`) e o carregamento de
 * malha, que hoje vive em `@/hooks/use-stage-mesh`.
 *
 * O que este arquivo ainda exporta é consumido pelo palco persistente
 * (`components/stage/field-stage.tsx`): `VtkScene`, `MeshData`, `Bounds`,
 * `AXIS_TRIAD` e `AXIS_LABEL_COLOR`.
 */

export interface MeshData {
  vertices: number[];
  cells: number[];
  /** Flat vertex-index pairs [a0,b0, a1,b1, ...] for the element-edge wireframe. */
  edges?: number[];
  element_type?: string;
  elements?: number[][];
  node_indices?: number[];
  analytical_frames?: AnalyticalFrames;
  time_steps: number[];
  fields: {
    [fieldName: string]: number[][];
  };
}

/** Axis-aligned bounding box of the mesh (world units). */
export interface Bounds {
  center: [number, number, number];
  size: [number, number, number];
  min: [number, number, number];
  max: [number, number, number];
  radius: number;
}

/** Minimal shape of the OrbitControls instance we touch. */
type ControlsLike = { target: THREE.Vector3; update: () => void } | null;

/* ── Scientific colormap: Google Turbo (via d3-scale-chromatic) ─────────────
 * Perceptually ordered — unlike the legacy rainbow/jet, equal data steps read
 * as equal colour steps, so field gradients are neither exaggerated nor
 * hidden. A 256-entry LUT keeps per-vertex per-frame cost to a lookup. */
const TURBO_LUT: [number, number, number][] = Array.from(
  { length: 256 },
  (_, i) => {
    const rgb = interpolateTurbo(i / 255)
      .match(/\d+(\.\d+)?/g)!
      .map(Number);
    return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
  },
);

/** Map a 0-1 scalar to a Turbo RGB triple (0-1 floats). */
function scalarToColor(t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  return TURBO_LUT[Math.round(clamped * 255)];
}

/** The 3D mesh rendered inside the Canvas */
function SimulationMesh({
  meshData,
  activeField,
  currentStepIndex,
  onFrameRendered,
  showWireframe,
  showXray,
  clippingPlanes,
}: {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  onFrameRendered?: () => void;
  showWireframe: boolean;
  showBoundaryLabels?: boolean;
  showXray: boolean;
  clippingPlanes: THREE.Plane[] | null;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const coloredFrame = useRef<{ step: number; field: string } | null>(null);

  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();

    const vertices = meshData.vertices ?? [];
    const cells = meshData.cells ?? [];

    const positions = new Float32Array(vertices);
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

    /* Atributo de cor alocado UMA vez, junto da geometria, e depois só mutado
       no lugar (ver o efeito de cores abaixo).
       Antes, cada troca de passo e cada troca de campo fazia
       `setAttribute("color", new BufferAttribute(...))`: o `dispose()` do
       three r175 só percorre os atributos que estão na geometria no momento
       do descarte, então todo atributo substituído deixava um buffer de GPU
       órfão, sem nenhum caminho que o liberasse. Com o `<Canvas>` do palco
       persistente — que nunca desmonta e portanto nunca chama
       `forceContextLoss()` — esses buffers passaram a durar a vida da ABA:
       720 KB por buffer numa malha de 60k nós, ~4,3 MB por passada de play.
       Nascendo com a geometria, o buffer é único e some com ela. */
    geo.setAttribute(
      "color",
      new THREE.BufferAttribute(new Float32Array(positions.length), 3),
    );

    // Build index from cell data (format: [3, i0, i1, i2, 3, i0, i1, i2, ...])
    const indices: number[] = [];
    let ptr = 0;
    while (ptr < cells.length) {
      const nVerts = cells[ptr];
      if (typeof nVerts !== "number" || nVerts <= 0) break;
      if (nVerts === 3) {
        indices.push(
          cells[ptr + 1],
          cells[ptr + 2],
          cells[ptr + 3],
        );
      }
      ptr += nVerts + 1;
    }
    if (indices.length > 0) {
      geo.setIndex(indices);
    }
    geo.computeVertexNormals();

    return geo;
  }, [meshData.vertices, meshData.cells]);

  // Element-edge overlay so users can see the FE mesh. Prefer the explicit
  // edges emitted by the generator (they reflect the element type — hex shows
  // quad edges, tet shows triangular faces). Legacy payloads retain all supplied surface edges.
  const wireframe = useMemo(() => {
    const verts = meshData.vertices ?? [];
    const positions: number[] = [];
    const pushEdge = (a: number, b: number) => {
      positions.push(verts[a * 3], verts[a * 3 + 1], verts[a * 3 + 2]);
      positions.push(verts[b * 3], verts[b * 3 + 1], verts[b * 3 + 2]);
    };

    const explicit = meshData.edges;
    if (explicit && explicit.length >= 2) {
      for (let e = 0; e + 1 < explicit.length; e += 2) {
        pushEdge(explicit[e], explicit[e + 1]);
      }
    } else {
      const boundaryEdges=surfaceEdges(meshData.cells ?? []);
      for(let i=0;i<boundaryEdges.length;i+=2) pushEdge(boundaryEdges[i],boundaryEdges[i+1]);
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(positions), 3),
    );
    return g;
  }, [meshData.vertices, meshData.cells, meshData.edges]);

  const nodeGeometry=useMemo(()=>{
    const g=new THREE.BufferGeometry();
    const ids=meshData.node_indices ?? [];
    g.setAttribute("position",new THREE.Float32BufferAttribute(ids.flatMap(i=>meshData.vertices.slice(3*i,3*i+3)),3));
    return g;
  },[meshData.node_indices,meshData.vertices]);
  useEffect(()=>()=>nodeGeometry.dispose(),[nodeGeometry]);

  // Dispose geometries on unmount or when they change
  useEffect(() => {
    return () => {
      geometry.dispose();
      wireframe.dispose();
    };
  }, [geometry, wireframe]);

  const globalRange = useMemo(() => meshFieldRange(meshData, activeField), [meshData, activeField]);

  // Apply scalar field colors using the GLOBAL range (scale stays fixed, colors change)
  useEffect(() => {
    const fieldSteps = meshData.fields?.[activeField];
    if (!fieldSteps || !geometry) return;

    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return;

    // Mutação no lugar do buffer que nasceu com a geometria — nada de
    // `setAttribute` aqui: ver o comentário do memo de geometria.
    const colorAttr = geometry.getAttribute("color");
    if (!(colorAttr instanceof THREE.BufferAttribute)) return;
    const colors = colorAttr.array as Float32Array;

    const range = globalRange.max - globalRange.min || 1;

    const nodes = Math.min(fieldData.length, colors.length / 3);
    for (let i = 0; i < nodes; i++) {
      const t = (fieldData[i] - globalRange.min) / range;
      const [r, g, b] = scalarToColor(t);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    colorAttr.needsUpdate = true;
    coloredFrame.current = { step: currentStepIndex, field: activeField };
  }, [geometry, meshData.fields, activeField, currentStepIndex, globalRange]);

  return (
    <group>
      {/* X-ray mode (the "Raio-X" toggle) fades the surface to translucent so
          the internal element edges (hex boxes / tetrahedra) become visible.
          Off by default → solid surface. `key` forces a fresh material so the
          transparency change takes effect cleanly when toggling. */}
      <mesh ref={meshRef} geometry={geometry} onAfterRender={() => {
        if (coloredFrame.current?.step === currentStepIndex && coloredFrame.current.field === activeField)
          onFrameRendered?.();
      }}>
        <meshStandardMaterial
          key={`${showXray ? "xray" : "solid"}-${clippingPlanes ? "clip" : "noclip"}`}
          vertexColors
          side={THREE.DoubleSide}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
          transparent={showXray}
          opacity={showXray ? 0.25 : 1}
          depthWrite={!showXray}
          clippingPlanes={clippingPlanes}
        />
      </mesh>
      {showWireframe && (meshData.element_type === "tet10" || meshData.element_type === "hex27") && <points geometry={nodeGeometry}><pointsMaterial color="#2dd4bf" size={3} sizeAttenuation={false} clippingPlanes={clippingPlanes}/></points>}
      {showWireframe && (
        <lineSegments geometry={wireframe}>
          <lineBasicMaterial
            key={clippingPlanes ? "clip" : "noclip"}
            color="#ced4ea"
            transparent
            opacity={0.55}
            clippingPlanes={clippingPlanes}
          />
        </lineSegments>
      )}
    </group>
  );
}

/* Convenção cartesiana X=vermelho / Y=verde / Z=azul (padrão de visualização
   científica: ParaView, Blender). Exceção documentada à paleta no DESIGN.md §4 —
   valores literais porque vão para materiais WebGL (não aceitam var(--...)).
   Fonte única (DESIGN.md): qualquer outro componente que precise da mesma
   tríade (ex.: FieldStage) importa daqui — nunca duplica os valores. */
export const AXIS_TRIAD = ["#e5484d", "#4ade80", "#60a5fa"] as const;
export const AXIS_LABEL_COLOR = "#f0f0f2"; /* = var(--text-primary) */

/** Axis label rendered as an HTML overlay in the 3D scene */
function AxisLabel({
  position,
  label,
  color,
}: {
  position: [number, number, number];
  label: string;
  color: string;
}) {
  return (
    <Html position={position} center distanceFactor={6} zIndexRange={[0, 0]}>
      <span
        style={{
          fontFamily: "var(--font-mono, monospace)",
          fontSize: 13,
          fontWeight: 700,
          color,
          textShadow: "0 0 4px rgba(0,0,0,0.8)",
          pointerEvents: "none",
          userSelect: "none",
        }}
      >
        {label}
      </span>
    </Html>
  );
}

/** BC label rendered as HTML overlay attached to a face */
function BCLabel({
  position,
  lines,
  borderColor,
}: {
  position: [number, number, number];
  lines: string[];
  borderColor: string;
}) {
  return (
    <Html position={position} center zIndexRange={[0, 0]} style={{ transform: 'none' }}>
      <div
        style={{
          background: "rgba(10,10,14,0.95)",
          backdropFilter: "blur(12px)",
          border: `2px solid ${borderColor}`,
          borderLeft: `4px solid ${borderColor}`,
          borderRadius: 10,
          padding: "12px 16px",
          pointerEvents: "none",
          userSelect: "none",
          whiteSpace: "nowrap",
          boxShadow: `0 8px 32px rgba(0,0,0,0.6), 0 0 20px ${borderColor}30`,
          minWidth: 140,
        }}
      >
        {lines.map((line, i) => (
          <div
            key={i}
            style={{
              fontFamily: "var(--font-mono, monospace)",
              fontSize: i === 0 ? 14 : 11,
              fontWeight: i === 0 ? 700 : 500,
              color: i === 0 ? borderColor : "#e8e8ec",
              lineHeight: 1.7,
              letterSpacing: "0.02em",
            }}
          >
            {line}
          </div>
        ))}
      </div>
    </Html>
  );
}

/** Simple arrow made from a line + small cone, pointing downward */
function CompressionArrow({
  position,
  length,
}: {
  position: [number, number, number];
  length: number;
}) {
  const [x, y, z] = position;
  const shaftEnd = z + length * 0.7;
  const tipEnd = z;

  return (
    <group>
      {/* Shaft */}
      <line>
        <bufferGeometry>
          <bufferAttribute
            attach="attributes-position"
            args={[new Float32Array([x, y, z + length, x, y, shaftEnd]), 3]}
            count={2}
            itemSize={3}
          />
        </bufferGeometry>
        <lineBasicMaterial color="#fbbf24" linewidth={3} />
      </line>
      {/* Arrowhead cone */}
      <mesh position={[x, y, tipEnd + length * 0.35]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[length * 0.12, length * 0.35, 8]} />
        <meshBasicMaterial color="#fbbf24" />
      </mesh>
    </group>
  );
}

/** Visual overlay showing boundary conditions on the mesh faces */
function BoundaryConditionOverlay({ meshData, showLabels = true, showAxisLabels = true }: { meshData: MeshData; showLabels?: boolean; showAxisLabels?: boolean }) {
  const { xMin, xMax, yMin, yMax, zMin, zMax } = useMemo(() => {
    let xMin = Infinity,
      xMax = -Infinity;
    let yMin = Infinity,
      yMax = -Infinity;
    let zMin = Infinity,
      zMax = -Infinity;
    const verts = meshData.vertices ?? [];
    if (verts.length === 0) return { xMin: 0, xMax: 1, yMin: 0, yMax: 1, zMin: 0, zMax: 1 };
    for (let i = 0; i < verts.length; i += 3) {
      const x = verts[i],
        y = verts[i + 1],
        z = verts[i + 2];
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;
    }
    return { xMin, xMax, yMin, yMax, zMin, zMax };
  }, [meshData.vertices]);

  const sizeX = xMax - xMin;
  const sizeY = yMax - yMin;
  const centerX = (xMin + xMax) / 2;
  const centerY = (yMin + yMax) / 2;
  const arrowLen = (zMax - zMin) * 0.25;

  // Positions for compression arrows (3x3 grid on bottom face)
  const arrowPositions = useMemo(() => {
    const positions: [number, number, number][] = [];
    for (let ix = 0; ix < 3; ix++) {
      for (let iy = 0; iy < 3; iy++) {
        const ax = xMin + sizeX * (0.25 + ix * 0.25);
        const ay = yMin + sizeY * (0.25 + iy * 0.25);
        positions.push([ax, ay, zMin]);
      }
    }
    return positions;
  }, [xMin, yMin, sizeX, sizeY, zMin]);

  // Bottom-face plane geometry (at z=zMin)
  const bottomPlaneGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(sizeX * 1.05, sizeY * 1.05);
    return g;
  }, [sizeX, sizeY]);

  // Top-face plane geometry (at z=zMax)
  const topPlaneGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(sizeX * 1.05, sizeY * 1.05);
    return g;
  }, [sizeX, sizeY]);

  // Edge geometries for visible outlines
  const bottomEdgesGeo = useMemo(
    () => new THREE.EdgesGeometry(bottomPlaneGeo),
    [bottomPlaneGeo],
  );
  const topEdgesGeo = useMemo(
    () => new THREE.EdgesGeometry(topPlaneGeo),
    [topPlaneGeo],
  );

  /* Descarte explícito das quatro geometrias do overlay.
     Elas são montadas com `<primitive object={…} attach="geometry">`, e o
     React Three Fiber NUNCA descarta primitives ("their state may be kept
     outside of React"). Enquanto o `<Canvas>` desmontava a cada troca de rota,
     o `forceContextLoss()` do desmonte limpava tudo; com o palco persistente
     do `ControlRoom` o canvas nunca desmonta, então cada troca de simulação
     vazava 4 geometrias (~16 buffers WebGL) pela vida inteira da aba. */
  useEffect(() => {
    return () => {
      bottomPlaneGeo.dispose();
      topPlaneGeo.dispose();
      bottomEdgesGeo.dispose();
      topEdgesGeo.dispose();
    };
  }, [bottomPlaneGeo, topPlaneGeo, bottomEdgesGeo, topEdgesGeo]);

  const axisLen = Math.max(sizeX, sizeY, zMax - zMin) * 0.6 + 0.3;

  return (
    <group>
      {/* ---- Bottom face: z=0 drained surface ---- */}
      <mesh
        position={[centerX, centerY, zMin]}
        /* PlaneGeometry faces +Z by default, which is correct for z=zMin */
      >
        <primitive object={bottomPlaneGeo} attach="geometry" />
        <meshBasicMaterial
          color="#2dd4bf"
          transparent
          opacity={0.15}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <lineSegments position={[centerX, centerY, zMin]}>
        <primitive object={bottomEdgesGeo} attach="geometry" />
        <lineBasicMaterial color="#2dd4bf" opacity={0.5} transparent />
      </lineSegments>

      {/* Compression arrows on bottom face */}
      {arrowPositions.map((pos, i) => (
        <CompressionArrow key={i} position={pos} length={arrowLen} />
      ))}

      {/* Bottom face label */}
      {showLabels && <BCLabel
        position={[centerX, yMax + sizeY * 0.15, zMin]}
        lines={["\u03C3_zz = \u2013P\u2080 (compression)", "p = 0 (drained)"]}
        borderColor="#2dd4bf"
      />}

      {/* ---- Top face: z=H fixed surface ---- */}
      <mesh position={[centerX, centerY, zMax]}>
        <primitive object={topPlaneGeo} attach="geometry" />
        <meshBasicMaterial
          color="#e5484d"
          transparent
          opacity={0.15}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <lineSegments position={[centerX, centerY, zMax]}>
        <primitive object={topEdgesGeo} attach="geometry" />
        <lineBasicMaterial color="#e5484d" opacity={0.5} transparent />
      </lineSegments>

      {/* Top face label */}
      {showLabels && <BCLabel
        position={[centerX, yMax + sizeY * 0.15, zMax]}
        lines={["Engastada (u = 0)"]}
        borderColor="#e5484d"
      />}

      {/* The orientation widget already labels X/Y/Z in the lower-right
          corner. Route viewers keep the model unobstructed; standalone scene
          consumers can still request these labels explicitly. */}
      {showAxisLabels && <>
        <AxisLabel position={[axisLen + 0.15, 0, 0]} label="X" color={AXIS_TRIAD[0]} />
        <AxisLabel position={[0, axisLen + 0.15, 0]} label="Y" color={AXIS_TRIAD[1]} />
        <AxisLabel position={[0, 0, axisLen + 0.15]} label="Z" color={AXIS_TRIAD[2]} />
      </>}
    </group>
  );
}

/**
 * Frames the camera on the mesh bounding box and keeps the near/far clipping
 * planes adapted to the camera distance every frame. This fixes large
 * geometries getting clipped ("disappearing") when zooming in or out: the
 * frustum always brackets the geometry instead of using fixed 0.1/1000 planes.
 */
function CameraRig({ bounds, fitKey }: { bounds: Bounds | null; fitKey: number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const viewportSize = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as unknown as ControlsLike;

  // Target camera position/look-at we ease toward (instead of snapping). The
  // OrbitControls target is the physical thing we animate; the camera position
  // follows so the framing move reads as a smooth dolly, not a cut.
  const desiredPos = useRef<THREE.Vector3 | null>(null);
  const desiredTarget = useRef<THREE.Vector3 | null>(null);
  const reducedMotion = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion.current = mq.matches;
    const onChange = () => {
      reducedMotion.current = mq.matches;
    };
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  // Compute the framing target whenever the mesh changes or the user clicks
  // "Enquadrar". prefers-reduced-motion snaps immediately; otherwise useFrame
  // eases toward the stored target over ~600ms.
  useEffect(() => {
    if (!bounds) return;
    const { center, radius } = bounds;
    const r = Math.max(radius, 1e-3);

    const fov = (camera.fov * Math.PI) / 180;
    const horizontalFov = 2 * Math.atan(Math.tan(fov / 2) * viewportSize.width / Math.max(1, viewportSize.height));
    const dist = (r / Math.sin(Math.min(fov, horizontalFov) / 2)) * 1.2;

    // Isometric-ish viewing direction (world is z-up).
    const dir = new THREE.Vector3(1, -1, 0.75).normalize();
    const pos = new THREE.Vector3(
      center[0] + dir.x * dist,
      center[1] + dir.y * dist,
      center[2] + dir.z * dist,
    );
    const target = new THREE.Vector3(center[0], center[1], center[2]);

    camera.near = Math.max(r * 0.01, dist - r * 2);
    camera.far = dist + r * 4;
    camera.updateProjectionMatrix();

    if (reducedMotion.current) {
      camera.position.copy(pos);
      if (controls) {
        controls.target.copy(target);
        controls.update();
      } else {
        camera.lookAt(target);
      }
      desiredPos.current = null;
      desiredTarget.current = null;
    } else {
      desiredPos.current = pos;
      desiredTarget.current = target;
    }
  }, [bounds, fitKey, camera, controls, viewportSize.width, viewportSize.height]);

  // Ease the camera toward the framing target with an exponential-decay lerp
  // (frame-rate independent). Converges then releases control back to the user.
  useFrame((_, delta) => {
    if (desiredPos.current && desiredTarget.current) {
      const k = 1 - Math.exp(-6 * Math.min(delta, 0.1));
      camera.position.lerp(desiredPos.current, k);
      if (controls) {
        controls.target.lerp(desiredTarget.current, k);
        controls.update();
      } else {
        camera.lookAt(desiredTarget.current);
      }
      const settled =
        camera.position.distanceTo(desiredPos.current) < 1e-3 &&
        (!controls ||
          controls.target.distanceTo(desiredTarget.current) < 1e-3);
      if (settled) {
        camera.position.copy(desiredPos.current);
        if (controls) {
          controls.target.copy(desiredTarget.current);
          controls.update();
        }
        desiredPos.current = null;
        desiredTarget.current = null;
      }
    }

    if (!bounds) return;
    const r = Math.max(bounds.radius, 1e-3);
    const tx = controls?.target.x ?? bounds.center[0];
    const ty = controls?.target.y ?? bounds.center[1];
    const tz = controls?.target.z ?? bounds.center[2];
    const d = Math.hypot(
      camera.position.x - tx,
      camera.position.y - ty,
      camera.position.z - tz,
    );
    const near = Math.max(r * 0.001, d - r * 2.5);
    const far = d + r * 2.5;
    if (
      Math.abs(camera.near - near) > near * 0.05 ||
      Math.abs(camera.far - far) > far * 0.05
    ) {
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }
  });

  return null;
}

/** Props de `VtkScene` — exatamente os valores que os filhos do antigo
 *  `<Canvas>` já consumiam; nenhum tipo novo, nenhuma prop nova. */
export interface VtkSceneProps {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  onFrameRendered?: () => void;
  showWireframe: boolean;
  showBoundaryLabels?: boolean;
  showAxisLabels?: boolean;
  showXray: boolean;
  clippingPlanes: THREE.Plane[] | null;
  zScale: number;
  scaledBounds: Bounds | null;
  fitKey: number;
}

/**
 * Conteúdo da cena 3D — luzes, malha, overlay de condições de contorno, rig de
 * câmera, controles de órbita, grade de referência e gizmo de eixos.
 *
 * Extraído do `<Canvas>` de `VtkViewer` (Task 7 da Sala de Controle) para que o
 * `FieldStage` possa montá-lo dentro do seu próprio `<Canvas>` persistente.
 * Decomposição pura: cada filho, cada prop e cada efeito permanecem
 * exatamente como estavam — a LUT Turbo, os planos de corte, o exagero em Z
 * e o gizmo de eixos não mudam de comportamento.
 */
export function VtkScene({
  showBoundaryLabels = true,
  showAxisLabels = true,
  meshData,
  activeField,
  currentStepIndex,
  onFrameRendered,
  showWireframe,
  showXray,
  clippingPlanes,
  zScale,
  scaledBounds,
  fitKey,
}: VtkSceneProps) {
  return (
    <>
      <ambientLight intensity={0.5} />
      <directionalLight position={[5, 5, 5]} intensity={1} />
      <directionalLight position={[-3, -3, 2]} intensity={0.3} />
      {/* Z exaggeration applies to the whole scene (mesh + BC overlay) —
          visualization only; field values and physics are untouched. */}
      <group scale={[1, 1, zScale]}>
        <SimulationMesh
          meshData={meshData}
          activeField={activeField}
          currentStepIndex={currentStepIndex}
          onFrameRendered={onFrameRendered}
          showWireframe={showWireframe}
          showXray={showXray}
          clippingPlanes={clippingPlanes}
        />
        <BoundaryConditionOverlay meshData={meshData} showLabels={showBoundaryLabels} showAxisLabels={showAxisLabels} />
      </group>
      <CameraRig bounds={scaledBounds} fitKey={fitKey} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.1} />
      {scaledBounds && (
        <gridHelper
          args={[
            Math.max(scaledBounds.size[0], scaledBounds.size[1], 1e-3) * 2.5,
            12,
            "#15151f",
            "#1a1a28",
          ]}
          position={[scaledBounds.center[0], scaledBounds.center[1], scaledBounds.min[2]]}
          rotation={[Math.PI / 2, 0, 0]}
        />
      )}
      {/* Orientation triad (replaces the raw axesHelper): clicking a face
          snaps the camera to that orthographic view. Colours match the
          HTML AxisLabel triad (X red, Y green, Z blue). */}
      <GizmoHelper alignment="bottom-right" margin={[64, 64]}>
        <GizmoViewport
          axisColors={[AXIS_TRIAD[0], AXIS_TRIAD[1], AXIS_TRIAD[2]]}
          labelColor={AXIS_LABEL_COLOR}
        />
      </GizmoHelper>
    </>
  );
}
