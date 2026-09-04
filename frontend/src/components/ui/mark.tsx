"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { interpolateTurbo } from "d3-scale-chromatic";
import { getDefaultMarkSolid, type MarkSolidData } from "@/components/hero/mark-solid";
import { MARK_DEPTH, MARK_GRADIENT_STOPS, MARK_PATH, MARK_SHADOW_OPACITY, MARK_TURBO_RANGE, MARK_VIEW } from "@/lib/mark-silhouette";
import { cn } from "@/lib/utils";

export interface MarkProps {
  size?: number;
  className?: string;
  /** Uses the same extruded Volve solid as the opening, projected in SVG. */
  rotating?: boolean;
}

interface ProjectedFace { points: string; color: string; depth: number; }

/**
 * Orthographically projects the exact non-indexed triangles used by the hero's
 * MarkSolidMesh. This keeps the header's rotation volumetric without another
 * WebGL context. The result is intentionally exported so the geometric claim
 * is testable outside a browser.
 */
export function projectMarkSolid(data: MarkSolidData, yaw: number, pitch: number): ProjectedFace[] {
  const vertices: Array<{ x: number; y: number; z: number; depth: number }> = [];
  const cosY = Math.cos(yaw); const sinY = Math.sin(yaw);
  const cosX = Math.cos(pitch); const sinX = Math.sin(pitch);
  for (let i = 0; i < data.positions.length; i += 3) {
    const x0 = data.positions[i]; const y0 = data.positions[i + 1]; const z0 = data.positions[i + 2];
    const x1 = x0 * cosY + z0 * sinY;
    const z1 = -x0 * sinY + z0 * cosY;
    vertices.push({ x: x1, y: y0 * cosX - z1 * sinX, z: y0 * sinX + z1 * cosX, depth: data.depth[i / 3] });
  }
  const minX = Math.min(...vertices.map((v) => v.x)); const maxX = Math.max(...vertices.map((v) => v.x));
  const minY = Math.min(...vertices.map((v) => v.y)); const maxY = Math.max(...vertices.map((v) => v.y));
  const span = Math.max(maxX - minX, maxY - minY, 1e-6);
  const scale = (MARK_VIEW * 0.76) / span;
  const offsetX = (MARK_VIEW - (maxX - minX) * scale) / 2 - minX * scale;
  const offsetY = (MARK_VIEW - (maxY - minY) * scale) / 2 + maxY * scale;
  const faces: ProjectedFace[] = [];
  for (let i = 0; i < vertices.length; i += 3) {
    const tri = vertices.slice(i, i + 3);
    faces.push({
      points: tri.map((v) => `${(v.x * scale + offsetX).toFixed(3)},${(-v.y * scale + offsetY).toFixed(3)}`).join(" "),
      color: interpolateTurbo((tri[0].depth + tri[1].depth + tri[2].depth) / 3),
      depth: (tri[0].z + tri[1].z + tri[2].z) / 3,
    });
  }
  return faces.sort((a, b) => a.depth - b.depth);
}

function SolidMark({ size, className }: Required<Pick<MarkProps, "size">> & Pick<MarkProps, "className">) {
  const [reduced, setReduced] = useState(false);
  const [phase, setPhase] = useState(0);
  const solid = useMemo(getDefaultMarkSolid, []);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduced(query.matches);
    apply(); query.addEventListener("change", apply); return () => query.removeEventListener("change", apply);
  }, []);
  useEffect(() => {
    if (reduced || typeof requestAnimationFrame !== "function") return;
    let frame = 0; let last = 0;
    const animate = (time: number) => { if (time - last >= 66) { last = time; setPhase((time / 6000) % 1); } frame = requestAnimationFrame(animate); };
    frame = requestAnimationFrame(animate); return () => cancelAnimationFrame(frame);
  }, [reduced]);
  const faces = useMemo(() => projectMarkSolid(solid, -0.7 + phase * Math.PI * 2, 0.46), [solid, phase]);
  return <svg data-testid="mark-solid" width={size} height={size} viewBox={`0 0 ${MARK_VIEW} ${MARK_VIEW}`} fill="none" aria-hidden="true" focusable="false" className={cn("shrink-0", className)}>{faces.map((face, i) => <polygon key={i} points={face.points} fill={face.color} stroke="var(--border-default)" strokeWidth="0.08" />)}</svg>;
}

export function Mark({ size = 18, className, rotating = false }: MarkProps) {
  const gradient = `marca-topo-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  if (rotating) return <SolidMark size={size} className={className} />;
  return <svg data-testid="mark" width={size} height={size} viewBox={`0 0 ${MARK_VIEW} ${MARK_VIEW}`} fill="none" aria-hidden="true" focusable="false" className={cn("shrink-0", className)}><defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">{Array.from({ length: MARK_GRADIENT_STOPS }, (_, i) => { const u = i / (MARK_GRADIENT_STOPS - 1); const t = MARK_TURBO_RANGE.from + u * (MARK_TURBO_RANGE.to - MARK_TURBO_RANGE.from); return <stop key={i} data-testid={`mark-stop-${i}`} offset={u} stopColor={interpolateTurbo(t)} />; })}</linearGradient></defs><path data-testid="mark-sombra" d={MARK_PATH} transform={`translate(0 ${MARK_DEPTH * 2})`} opacity={MARK_SHADOW_OPACITY} className="fill-accent-pressed" /><path data-testid="mark-lateral" d={MARK_PATH} transform={`translate(0 ${MARK_DEPTH})`} className="fill-accent-pressed" /><path data-testid="mark-topo" d={MARK_PATH} fill={`url(#${gradient})`} /></svg>;
}
