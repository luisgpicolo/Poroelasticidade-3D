import { NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import { solverStore } from "@/app/api/v1/solver/_solver-store";
import { analyticalSimulation } from "@/lib/analytical-simulation";

/** Probe curves use the same physics and geometry as the displayed mesh. */
export async function GET(_request: Request, context: {params:Promise<{id:string}>}) {
  const {id}=await context.params;
  const results=solverStore.getResults(id);
  if(results?.probes) return NextResponse.json(results.probes);
  const simulation=store.get(id);
  if(!simulation) return NextResponse.json({reason:"not_found_on_this_instance",error:"Simulation not found"},{status:404});
  if(simulation.solver_settings?.solver_type?.startsWith("fenicsx")) return NextResponse.json({error:"FEM probe results unavailable"},{status:404});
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
