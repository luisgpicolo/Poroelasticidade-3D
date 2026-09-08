"use client";

import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { Environment, Lightformer, OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { PerspectiveCamera, Vector3 } from "three";
import { buildVolveMesh, createVolveGeometry, type VolveGrid } from "@/components/hero/volve-geometry";
import { createHighlightMaterial } from "@/components/hero/ripple-material";
import { previewFitDistance } from "@/lib/reservoir-preview-3d";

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
  const distance = previewFitDistance(data.bounds, size.width / Math.max(1, size.height));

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
    <mesh geometry={geometry} material={material} rotation={[0, angle * Math.PI / 180, 0]} dispose={null}
      onAfterRender={() => { if (!announced.current) { announced.current = true; onReady(); } }} />
    <OrbitControls ref={controls} makeDefault enablePan={false} enableZoom={false}
      enableDamping dampingFactor={0.08} autoRotate={spinning} autoRotateSpeed={0.65} />
  </>;
}

/** One bounded selection preview; no canvases are created for gallery cards. */
export default function ReservoirPreviewScene(props: ReservoirPreviewSceneProps) {
  return <Canvas camera={{ fov: 36, position: [4, 3, 4] }} dpr={[1, 1.5]}
    frameloop={!props.active ? "never" : props.spinning ? "always" : "demand"}
    gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}
    onCreated={({ gl }) => {
      gl.setClearColor(0x000000, 1);
      gl.domElement.addEventListener("webglcontextlost", props.onUnavailable, { once: true });
    }}
    onContextMenu={event => event.preventDefault()}
    fallback={<span>Your browser cannot display the interactive 3D preview.</span>}>
    <SelectedReservoir {...props} />
  </Canvas>;
}
