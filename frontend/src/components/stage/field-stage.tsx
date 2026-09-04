"use client";

import { Canvas } from "@react-three/fiber";
import { GizmoHelper, GizmoViewport } from "@react-three/drei";
import { useStageStore } from "@/lib/stores/stage";
import { Atmosphere } from "./atmosphere";

/* Convenção cartesiana X=vermelho / Y=verde / Z=azul — a MESMA paleta do
 * gizmo em vtk-viewer.tsx (exceção documentada à paleta no DESIGN.md §4):
 * valores literais porque vão para materiais WebGL (não aceitam var(--...)). */
const AXIS_TRIAD = ["#e5484d", "#4ade80", "#60a5fa"] as const;
const AXIS_LABEL_COLOR = "#f0f0f2"; /* = var(--text-primary) */

/**
 * O palco 3D persistente: o único `<Canvas>` do app que não pertence a uma
 * rota. Vive no layout raiz (Task 8) e nunca desmonta ao navegar — por isso
 * não recebe dados por prop, lê tudo da store do palco (`useStageStore`).
 *
 * Nesta tarefa a cena é OCIOSA: luzes, uma grade de referência e o gizmo de
 * eixos, sem malha. Ligar a malha real ao palco (via `VtkScene`, extraída de
 * `vtk-viewer.tsx`) é da Task 13 — aqui apenas o chão é construído.
 */
export function FieldStage() {
  const intensity = useStageStore((s) => s.intensity);
  const specimen = useStageStore((s) => s.specimen);

  return (
    <div
      data-testid="field-stage"
      data-stage-specimen={specimen}
      className="relative h-full w-full"
    >
      <div
        className="absolute inset-0"
        style={{
          opacity: intensity,
          transition: "opacity var(--duration-base) var(--ease-standard)",
        }}
      >
        <Canvas camera={{ position: [3, 2.5, 3], fov: 45, up: [0, 0, 1] }}>
          <ambientLight intensity={0.5} />
          <directionalLight position={[5, 5, 5]} intensity={1} />
          <directionalLight position={[-3, -3, 2]} intensity={0.3} />
          <gridHelper
            args={[10, 12, "#15151f", "#1a1a28"]}
            rotation={[Math.PI / 2, 0, 0]}
          />
          {/* Orientation triad — mesma convenção de cor do gizmo em
              vtk-viewer.tsx (X vermelho, Y verde, Z azul). */}
          <GizmoHelper alignment="bottom-right" margin={[64, 64]}>
            <GizmoViewport
              axisColors={[AXIS_TRIAD[0], AXIS_TRIAD[1], AXIS_TRIAD[2]]}
              labelColor={AXIS_LABEL_COLOR}
            />
          </GizmoHelper>
        </Canvas>
      </div>
      <Atmosphere intensity={intensity} />
    </div>
  );
}

export default FieldStage;
