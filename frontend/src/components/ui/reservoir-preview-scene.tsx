"use client";

import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { Environment, Lightformer, OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { PerspectiveCamera, Vector3 } from "three";
import { buildVolveMesh, createVolveGeometry, type VolveGrid } from "@/components/hero/volve-geometry";
import { createHighlightMaterial } from "@/components/hero/ripple-material";
import {
  PREVIEW_MAX_POLAR_ANGLE,
  PREVIEW_MIN_POLAR_ANGLE,
  previewFitDistance,
} from "@/lib/reservoir-preview-3d";

export interface ReservoirPreviewSceneProps {
  grid: VolveGrid;
  exaggeration: number;
  angle: number;
  resetKey: number;
  active: boolean;
  spinning: boolean;
  onReady: () => void;
  onUnavailable: () => void;
}

function SelectedReservoir({ grid, exaggeration, angle, resetKey, active, spinning, onReady }: ReservoirPreviewSceneProps) {
  const data = useMemo(() => buildVolveMesh(grid, { zExaggeration: exaggeration, edgeSubdivisions: 2 }), [grid, exaggeration]);
  const geometry = useMemo(() => createVolveGeometry(data), [data]);
  const { material } = useMemo(() => createHighlightMaterial(), []);
  const { camera, size, invalidate } = useThree();
  const controls = useRef<OrbitControlsImpl>(null);
  const announced = useRef(false);
  const distance = useMemo(() => previewFitDistance(
    data.bounds, size.width / Math.max(1, size.height), 36, data.positions,
  ), [data, size.width, size.height]);
  const center = useMemo(() => new Vector3(
    (data.bounds.min[0] + data.bounds.max[0]) / 2,
    (data.bounds.min[1] + data.bounds.max[1]) / 2,
    (data.bounds.min[2] + data.bounds.max[2]) / 2,
  ), [data.bounds]);

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  // Reduced-motion and paused previews still need a frame on re-entering view.
  useEffect(() => { if (active) invalidate(); }, [active, invalidate]);

  useLayoutEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    camera.fov = 36;
    camera.near = 0.01;
    camera.far = Math.max(100, distance * 12);
    camera.up.set(0, 1, 0);
    camera.position.copy(new Vector3(1.3, 0.95, 1.65).normalize().multiplyScalar(distance));
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    controls.current?.target.set(0, 0, 0);
    controls.current?.update();
    invalidate();
  }, [camera, distance, resetKey, grid, invalidate]);

  return <>
    <Environment resolution={128} frames={1}>
      <Lightformer intensity={2.2} position={[0, 3, 2]} scale={[6, 3, 1]} color="#dff7f2" />
      <Lightformer intensity={1.4} position={[-4, 1, 1]} scale={[3, 6, 1]} color="#2dd4bf" />
      <Lightformer intensity={1.1} position={[4, -1, 1]} scale={[3, 6, 1]} color="#fbbf24" />
      <Lightformer intensity={0.8} position={[0, -3, 1]} scale={[6, 2, 1]} color="#8a8aa3" />
    </Environment>
    <ambientLight intensity={0.45} />
    <directionalLight position={[4, 6, 3]} intensity={2.4} />
    <directionalLight position={[-5, 2.5, -4]} intensity={1.3} color="#2dd4bf" />
    <directionalLight position={[0, -4, 2]} intensity={0.6} />
    <group rotation={[0, angle * Math.PI / 180, 0]}>
      <mesh geometry={geometry} material={material} position={center.clone().multiplyScalar(-1)} dispose={null}
        onAfterRender={() => { if (!announced.current) { announced.current = true; onReady(); } }} />
    </group>
    <OrbitControls ref={controls} makeDefault enablePan={false} enableZoom={false}
      minPolarAngle={PREVIEW_MIN_POLAR_ANGLE} maxPolarAngle={PREVIEW_MAX_POLAR_ANGLE}
      enableDamping dampingFactor={0.08} autoRotate={spinning} autoRotateSpeed={0.65} />
  </>;
}

/** Keep the listener scoped to the mounted R3F tree: disposing a Canvas during
 * Fast Refresh must not mark the persistent parent preview as unsupported. */
function ContextLossGuard({ onUnavailable }: Pick<ReservoirPreviewSceneProps, "onUnavailable">) {
  const { gl } = useThree();

  useEffect(() => {
    const handleLoss = (event: Event) => {
      event.preventDefault();
      onUnavailable();
    };
    gl.domElement.addEventListener("webglcontextlost", handleLoss);
    return () => gl.domElement.removeEventListener("webglcontextlost", handleLoss);
  }, [gl, onUnavailable]);

  return null;
}

/** One bounded selection preview; no canvases are created for gallery cards. */
export default function ReservoirPreviewScene(props: ReservoirPreviewSceneProps) {
  return <Canvas camera={{ fov: 36, position: [4, 3, 4] }} dpr={[1, 1.5]}
    frameloop={!props.active ? "never" : props.spinning ? "always" : "demand"}
    gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}
    onCreated={({ gl }) => gl.setClearColor(0x000000, 1)}
    onContextMenu={event => event.preventDefault()}
    fallback={<span>Your browser cannot display the interactive 3D preview.</span>}>
    <ContextLossGuard onUnavailable={props.onUnavailable} />
    <SelectedReservoir {...props} />
  </Canvas>;
}
