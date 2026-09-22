import { NextResponse } from "next/server";
import { getBackendUrl, proxyToBackend } from "../solver/_backend-proxy";
import { modelsStore } from "./_models-store";

// Force dynamic (never cache this route)
export const dynamic = "force-dynamic";

/** GET /api/v1/surrogate-models -- list surrogate models from backend or fallback */
export async function GET() {
  // Read the configured backend, with no invented host: the previous
  // `|| "http://backend:8000"` default is a Compose service name that only
  // resolves inside the Compose network, so on Vercel every request first paid
  // a DNS failure before reaching the local store below.
  const backendUrl = getBackendUrl();
  if (backendUrl) {
    try {
      const backendResp = await fetch(`${backendUrl}/api/v1/analytics/surrogates`, {
        headers: { "Content-Type": "application/json", "ngrok-skip-browser-warning": "true" },
        cache: "no-store",
      });
      const data = await backendResp.json();
      if (data.models && Object.keys(data.models).length > 0) {
        // Transform backend format to SurrogateModel[] array
        const models = Object.entries(data.models).map(([key, m]: [string, any], i: number) => {
          const r2 = m.r2 || {};
          // Average only over real numeric scores — models that do not predict a
          // target report null for it, which must not dilute (or crash) the mean.
          const r2Values = Object.values(r2).filter(
            (v): v is number => typeof v === "number" && Number.isFinite(v),
          );
          const avgR2 = r2Values.length
            ? r2Values.reduce((a, b) => a + b, 0) / r2Values.length
            : 0;
          return {
            id: `sm-${key}-${i}`,
            name: key.replace(/_/g, " ").replace(/\b\w/g, (c: string) => c.toUpperCase()),
            model_type: key,
            r2_score: parseFloat(avgR2.toFixed(4)),
            mae: Object.values(m.mae || {})[0] || 0,
            rmse: Object.values(m.rmse || {})[0] || 0,
            training_samples: data.training_samples || 0,
            input_parameters: data.feature_names || ["k", "E", "alpha", "phi", "nu"],
            output_parameters: data.target_names || ["max_displacement", "max_pressure", "consolidation_time"],
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            inference_time_ms: m.inference_time_ms || 0,
            speedup_vs_fem: m.speedup_vs_fem || 0,
            r2_per_target: r2,
          };
        });
        return NextResponse.json(models);
      }
    } catch { /* fall through */ }
  }

  // Fallback to in-memory demo store
  const models = Array.from(modelsStore.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
  return NextResponse.json(models);
}
