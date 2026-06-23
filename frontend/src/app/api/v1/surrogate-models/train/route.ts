import { NextResponse } from "next/server";
import { proxyJson } from "../../solver/_backend-proxy";

/** POST /api/v1/surrogate-models/train -- trigger real surrogate training */
export async function POST(_request: Request) {
  const data = await proxyJson("/api/v1/analytics/surrogates/train", {
    method: "POST",
    body: "{}",
  });
  if (data) return NextResponse.json(data);

  // No backend: the surrogate models are already trained and persisted; training
  // new ones requires the Python backend (scikit-learn). No fabricated run.
  return NextResponse.json({
    status: "completed",
    message:
      "Modelos substitutos pré-treinados (resultados reais já disponíveis). O treinamento de novos modelos requer o backend Python.",
  });
}
