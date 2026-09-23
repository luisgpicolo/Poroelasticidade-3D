import { NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import { solverStore } from "@/app/api/v1/solver/_solver-store";
import { fetchFemRunResults } from "@/app/api/v1/_fem-run";
import { isFemRunId, isFemSolverType } from "@/lib/backend-simulation";
import { analyticalSimulation } from "@/lib/analytical-simulation";

/** Probe curves use the same physics and geometry as the displayed mesh. */
export async function GET(request: Request, context: {params:Promise<{id:string}>}) {
  const {id}=await context.params;
  const results=solverStore.getResults(id);
  if(results?.probes) return NextResponse.json(results.probes);
  const simulation=store.get(id);
  // Uma execução FEM não é reprodutível no navegador, mas o worker guarda a sua
  // linha central de sondas junto do resultado (`solver/fem_payload`). Recusar
  // aqui com 404 — "FEM probe results unavailable" — escrevia um erro no
  // console do visualizador para um comportamento esperado E escondia dados que
  // existem. Pergunta-se ao backend ANTES de recusar, e antes mesmo de exigir o
  // registro local: numa aba nova este servidor não tem registro nenhum.
  const isFem=isFemSolverType(simulation?.solver_settings?.solver_type) || (!simulation && isFemRunId(id));
  if(isFem) {
    const backend=await fetchFemRunResults(id, request.headers.get("authorization"));
    if(backend?.probes?.probe_lines?.length) return NextResponse.json(backend.probes);
    return NextResponse.json({
      reason:"fem_probes_not_stored",
      error:"This FEniCSx run has no probe history stored. The worker records a centre-line probe with every completed run: re-run it to get one.",
    },{status:404});
  }
  if(!simulation) return NextResponse.json({reason:"not_found_on_this_instance",error:"Simulation not found"},{status:404});
  if(simulation.status !== "completed") return NextResponse.json({error:"Simulation has no completed result"},{status:409});
  try {
    const result=await analyticalSimulation(simulation);
    return NextResponse.json(result.probes);
  } catch (error) {
    // Mesma razão do `catch` da rota de malha (FE-A-02): a mensagem da recusa
    // real é a única que permite diagnosticar o 422 pelo corpo da resposta.
    return NextResponse.json({
      reason:"missing_geometry",
      error: error instanceof Error ? error.message : "Simulation has no supported reservoir dimensions",
    },{status:422});
  }
}
