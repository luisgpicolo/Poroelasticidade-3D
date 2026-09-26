"use client";

import { useEffect, useMemo } from "react";
import { Canvas } from "@react-three/fiber";
import {
  Environment,
  GizmoHelper,
  GizmoViewport,
  Lightformer,
} from "@react-three/drei";
import { useStageStore } from "@/lib/stores/stage";

import {
  AXIS_TRIAD,
  AXIS_LABEL_COLOR,
  ReferenceGrid,
  VtkScene,
} from "@/components/viewer/vtk-viewer";
import {
  MESH_FIELD_KEY,
  isRenderableMesh,
  useStageMesh,
} from "@/hooks/use-stage-mesh";
import { MicroLabel } from "@/components/ui/hud";
import {
  autoZExaggeration,
  computeMeshBounds,
  scaleBoundsZ,
} from "@/lib/mesh-bounds";

// Fonte única (DESIGN.md §4): a tríade de cor dos eixos vem de vtk-viewer.tsx,
// nunca é redeclarada aqui — evita divergência silenciosa se a paleta mudar.

/* Estado de viewer que morava na barra de ferramentas do `VtkViewer` — malha
   de elementos, raio-X, plano de corte e "Enquadrar". A barra pertencia àquele
   componente e não foi recriada aqui (barra nova é escopo de outra tarefa),
   então o palco assume EXATAMENTE os mesmos valores iniciais que o viewer
   assumia ao abrir. Assim a primeira imagem é idêntica à de antes; o que falta
   é o controle, não o comportamento. */

const SHOW_XRAY = false;
const CLIPPING_PLANES = null;
/** `CameraRig` já reenquadra sozinho quando a caixa da malha muda; a chave só
 *  existia para o botão "Enquadrar", que hoje não tem onde ser apertado. */


/**
 * Luz do palco — UMA vez, no `<Canvas>` persistente, para a cena ociosa e para
 * a do campo (trocar de simulação não regera o ambiente).
 *
 * Inspirada no herói (branco suave em cima, rim teal, rim âmbar, preenchimento
 * neutro baixo), mas no mundo Z-UP do palco e com uma regra a mais: a cor dos
 * Lightformers só aparece no ESPECULAR. O material do campo reduz a parcela
 * difusa do ambiente à luminância (`neutralizeIblDiffuse` em vtk-viewer.tsx) e
 * todas as luzes diretas são brancas — nenhuma luz tinge o colormap.
 *
 * Os rims ficam atrás do modelo em relação à câmera padrão (que olha de +X/−Y):
 * teal atrás-à-esquerda (−X), âmbar atrás-à-direita (+Y).
 */
function StageLighting() {
  return (
    <>
      <Environment resolution={256} frames={1}>
        {/* Chave branca larga no alto (~70° de elevação). */}
        <Lightformer intensity={1.8} position={[1.5, -1.5, 6]} scale={[9, 5, 1]} color="#eef4f3" />
        {/* Rims em disco, baixos (~5° de elevação): pegam paredes e facetas
            inclinadas, mas não o topo plano visto de cima — o reflexo de um
            topo quase horizontal, com a câmera a ~25°, sobe a ~25° e passa por
            cima deles, então o topo mostra a cor do dado, não um espelho. */}
        <Lightformer form="circle" intensity={1.8} position={[-6, 0.6, 0.5]} scale={2.6} color="#2dd4bf" />
        <Lightformer form="circle" intensity={1.5} position={[0.6, 6, 0.5]} scale={2.6} color="#fbbf24" />
        {/* Preenchimento neutro por baixo, fraco. */}
        <Lightformer intensity={0.6} position={[3, -3, -5]} scale={[8, 3, 1]} color="#8e8e92" />
      </Environment>
      <ambientLight intensity={0.35} />
      <directionalLight position={[2.5, -3.5, 7]} intensity={2.2} />
      <directionalLight position={[-4, 2, 2]} intensity={0.55} />
    </>
  );
}

/**
 * Cena ociosa: grade de referência e gizmo de eixos, sem malha.
 * É a resposta honesta quando não há simulação em cena (`/settings`, primeiro
 * carregamento, falha ao carregar) — nada de geometria de mentira.
 */
function IdleScene() {
  return (
    <>
      <ReferenceGrid center={[0, 0]} z={0} extent={10} />
      {/* Orientation triad — mesma convenção de cor do gizmo em
          vtk-viewer.tsx (X vermelho, Y verde, Z azul). */}
      <GizmoHelper alignment="bottom-right" margin={[64, 64]}>
        <GizmoViewport
          axisColors={[AXIS_TRIAD[0], AXIS_TRIAD[1], AXIS_TRIAD[2]]}
          labelColor={AXIS_LABEL_COLOR}
        />
      </GizmoHelper>
    </>
  );
}

/**
 * O palco 3D persistente: o único `<Canvas>` do app que não pertence a uma
 * rota. Vive no layout raiz (Task 8) e nunca desmonta ao navegar — por isso
 * não recebe dados por prop, lê tudo da store do palco (`useStageStore`).
 *
 * Com uma simulação em cena ele monta a `VtkScene` (extraída de
 * `vtk-viewer.tsx`, usada como está: LUT Turbo, planos de corte, exagero em Z,
 * setas de carga e gizmo intactos). Sem simulação — ou em rotas que declaram
 * `specimen: "none"` — a cena fica ociosa. O `<Canvas>` é o mesmo nos dois
 * casos: o que troca é o conteúdo, nunca o canvas.
 */
export function FieldStage() {
  const wireframe = useStageStore((s) => s.wireframe);
  const fitKey = useStageStore((s) => s.fitKey);
  const intensity = useStageStore((s) => s.intensity);
  const specimen = useStageStore((s) => s.specimen);
  const simulationId = useStageStore((s) => s.simulationId);
  const field = useStageStore((s) => s.field);
  const timestep = useStageStore((s) => s.timestep);
  const zExaggeration = useStageStore((s) => s.zExaggeration);
  const setZExaggeration = useStageStore((s) => s.setZExaggeration);

  // `specimen: "none"` (ex.: /settings) é palco ocioso por contrato: nem se
  // pede a malha, mesmo que a store ainda guarde a última simulação visitada.
  const { meshData, isLoading, error } = useStageMesh(
    specimen === "none" ? null : simulationId,
  );

  /* `hasMesh` exige a malha INTEIRA (vértices + células + campos), não só
     vértices: um payload truncado com `vertices` mas sem `fields` era rotulado
     "loaded" e ia lançar `TypeError` dentro do `<Canvas>`. */
  const hasMesh = isRenderableMesh(meshData);

  // A rota pediu uma malha? Só nesse caso "sem malha" é notícia.
  const wantsMesh = specimen !== "none" && !!simulationId;

  /* Estado honesto (Restrição 2): "não consegui carregar" e "não há nada para
     mostrar" não podem desenhar a mesma tela. Malha que chegou incompleta é
     falha, não vazio — dizer "ocioso" nesse caso era o silêncio que fazia a
     rota parecer "nenhuma simulação selecionada". */
  const failure = wantsMesh
    ? (error ??
      (meshData && !hasMesh
        ? "Incomplete mesh: cells or time-step fields are missing."
        : null))
    : null;

  const meshStatus = hasMesh
    ? "loaded"
    : failure
      ? "error"
      : wantsMesh && isLoading
        ? "loading"
        : "idle";

  // Caixa envolvente da malha — enquadra a câmera e dimensiona a grade.
  const bounds = useMemo(
    () => (hasMesh ? computeMeshBounds(meshData.vertices) : null),
    [hasMesh, meshData],
  );

  // Exagero vertical automático para lajes muito achatadas (reservatórios
  // reais). A store é a fonte única do valor — assim o número que o palco
  // desenha é o mesmo que qualquer leitura de HUD mostrar.
  useEffect(() => {
    if (!bounds) return;
    setZExaggeration(autoZExaggeration(bounds));
  }, [bounds, setZExaggeration]);

  const scaledBounds = useMemo(
    () => scaleBoundsZ(bounds, zExaggeration),
    [bounds, zExaggeration],
  );

  // Enum da store → chave do campo no payload. Se o campo pedido não existe
  // nesta malha, cai no primeiro disponível (era o que o viewer fazia ao
  // carregar) em vez de desenhar uma superfície sem cor.
  const activeField = useMemo(() => {
    const key = MESH_FIELD_KEY[field];
    if (!meshData?.fields) return key;
    if (meshData.fields[key]) return key;
    return Object.keys(meshData.fields)[0] ?? key;
  }, [meshData, field]);

  return (
    <div
      data-testid="field-stage"
      data-stage-specimen={specimen}
      data-stage-mesh={meshStatus}
      className="relative h-full w-full"
    >
      <div
        className="absolute inset-0"
        style={{
          opacity: intensity,
          transition: "opacity var(--duration-base) var(--ease-standard)",
        }}
      >
        <Canvas
          camera={{
            position: [3, 2.5, 3],
            fov: 45,
            up: [0, 0, 1],
            near: 0.01,
            far: 5000,
          }}
          // Recorte local por material (o plano de corte) e buffer de desenho
          // preservado (sem ele qualquer captura de tela sai preta).
          // `flat` = SEM tone mapping (o R3F usa ACES por padrão). Medido numa
          // bancada com o mesmo material e as mesmas luzes (Turbo em 7 valores,
          // facetas em todas as orientações): erro de matiz mediano 0,6° sem
          // tone mapping, 1,4° com o Neutral (o "pé" dele satura os escuros) e
          // 4,8° com o ACES. A superfície tem especular baixo, então o que
          // satura é só o brilho das facetas — o difuso chega à tela como
          // albedo × luz, exatamente a cor da legenda escalada.
          flat
          gl={{ preserveDrawingBuffer: true }}
          onCreated={({ gl }) => {
            gl.localClippingEnabled = true;
          }}
        >
          <StageLighting />
          {hasMesh ? (
            <VtkScene
              meshData={meshData}
              activeField={activeField}
              currentStepIndex={timestep}
              onFrameRendered={() => {
                if (simulationId) useStageStore.getState().markFrameRendered(simulationId, timestep, field);
              }}
              showBoundaryLabels={false}
              showAxisLabels={false}
              showWireframe={wireframe}
              showXray={SHOW_XRAY}
              clippingPlanes={CLIPPING_PLANES}
              zScale={zExaggeration}
              scaledBounds={scaledBounds}
              fitKey={fitKey}
            />
          ) : (
            <IdleScene />
          )}
        </Canvas>
      </div>
      {/* Leitura honesta do canal da malha. `pointer-events-none`: o palco não
          ganha alvo de clique novo — o contrato do z0 continua sendo o do
          `<canvas>`. */}
      {meshStatus === "error" ? (
        <div
          data-testid="stage-mesh-failure"
          role="status"
          className="pointer-events-none absolute inset-0 flex items-center justify-center p-6"
        >
          <div className="glass flex max-w-[380px] flex-col items-start gap-2 rounded-lg p-4">
            <MicroLabel>Mesh · unavailable</MicroLabel>
            <p className="text-[length:var(--text-base)] text-primary">
              Unable to load this simulation&apos;s mesh.
            </p>
            <p className="font-mono text-[length:var(--text-xs)] break-words text-tertiary">
              {failure}
            </p>
          </div>
        </div>
      ) : null}
      {meshStatus === "loading" ? (
        <div
          data-testid="stage-mesh-loading"
          role="status"
          className="pointer-events-none absolute inset-0 flex items-center justify-center p-6"
        >
          <MicroLabel>Loading mesh…</MicroLabel>
        </div>
      ) : null}

    </div>
  );
}

export default FieldStage;
