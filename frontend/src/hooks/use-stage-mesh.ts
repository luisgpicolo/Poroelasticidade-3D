"use client";

import { useEffect, useState } from "react";
import { apiClient } from "@/lib/api-client";
import type { MeshData } from "@/components/viewer/vtk-viewer";
import type { StageField } from "@/lib/stores/stage";

/**
 * Carrega a malha da simulação que está em cena no palco persistente.
 *
 * Antes esse carregamento vivia dentro do `VtkViewer` — que a rota montava.
 * Como agora o palco (`FieldStage`) é quem desenha e ele não pertence a
 * nenhuma rota, o carregamento veio junto: o palco pede a malha do
 * `simulationId` publicado na store e as rotas seguem finas (só publicam id,
 * passo e campo).
 *
 * Semântica idêntica à do `VtkViewer` (nada de novo, nada a menos):
 * `apiClient.getSimulationMesh` — que prefere a malha calculada no cliente e
 * guardada em `localStorage` pelo solver, e só cai na rota
 * `/api/v1/simulations/[id]/mesh` quando esse cache não existe.
 * Troca de `simulationId` limpa a malha antiga imediatamente (nada de quadro
 * velho sob rótulo novo) e cancela a resposta em voo.
 */

/**
 * Enum da store → chave do campo no payload da malha.
 * Inverso do `STAGE_FIELD_MAP` de `app/simulations/[id]/page.tsx`: o backend
 * emite `von_mises` (snake_case), a store guarda `vonMises`.
 */
export const MESH_FIELD_KEY: Record<StageField, string> = {
  displacement: "displacement",
  pressure: "pressure",
  vonMises: "von_mises",
};

/**
 * Uma malha só é desenhável quando traz os três pedaços que a cena indexa:
 * vértices, células e ao menos um campo com ao menos um passo de tempo.
 *
 * Conferir só `vertices` (o que se fazia antes) deixava passar payload
 * truncado — malha velha no `localStorage`, resposta parcial da rota de API —
 * até `SimulationMesh`, que lançava `TypeError` ao indexar
 * `fields[activeField]` dentro do `<Canvas>` do layout raiz.
 *
 * Par tipado de `isUsableMeshPayload` (`@/lib/api-client`), que faz a mesma
 * pergunta sobre JSON cru na fronteira de desserialização; aqui a fronteira é
 * a do palco, e vale para malha vinda de qualquer origem.
 */
export function isRenderableMesh(mesh: MeshData | null): mesh is MeshData {
  if (!mesh) return false;
  if (!Array.isArray(mesh.vertices) || mesh.vertices.length === 0) return false;
  if (!Array.isArray(mesh.cells) || mesh.cells.length === 0) return false;
  if (!mesh.fields || typeof mesh.fields !== "object") return false;
  return Object.values(mesh.fields).some(
    (steps) => Array.isArray(steps) && steps.length > 0 && Array.isArray(steps[0]),
  );
}

export interface StageMesh {
  meshData: MeshData | null;
  isLoading: boolean;
  error: string | null;
}

const IDLE: StageMesh = { meshData: null, isLoading: false, error: null };

export function useStageMesh(simulationId: string | null): StageMesh {
  const [state, setState] = useState<StageMesh>(IDLE);

  useEffect(() => {
    if (!simulationId) {
      // Sem simulação em cena: o palco volta a ser ocioso e a malha antiga é
      // liberada (payloads de campo por passo são grandes).
      setState(IDLE);
      return;
    }

    let cancelled = false;
    setState({ meshData: null, isLoading: true, error: null });

    apiClient
      .getSimulationMesh(simulationId)
      .then((data) => {
        if (cancelled) return;
        setState({ meshData: data as MeshData, isLoading: false, error: null });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setState({
          meshData: null,
          isLoading: false,
          error: err instanceof Error ? err.message : "Falha ao carregar a malha",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [simulationId]);

  return state;
}

export default useStageMesh;
