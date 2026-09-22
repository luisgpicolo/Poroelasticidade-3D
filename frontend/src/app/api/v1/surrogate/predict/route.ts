import { NextRequest, NextResponse } from "next/server";
import { analyticalScalars } from "@/lib/analytical-metrics";

/**
 * POST /api/v1/surrogate/predict
 *   Receives parameters {k, E, alpha, phi, nu} and returns the REAL analytical
 *   Terzaghi physics (the same closed form the surrogates were trained
 *   against) — labelled honestly as analytical, since the scikit-learn
 *   surrogates cannot run in the browser.
 *
 *   It no longer proxies `/api/v1/analytics/surrogates/predict`: FastAPI
 *   exposes `/analytics/surrogates/{surrogate_id}/predict`, which needs a
 *   surrogate UUID and a `{input_values, return_uncertainty}` body. This route
 *   has neither, and `/analytics/surrogates` returns models keyed by name
 *   rather than by that UUID, so the call could only ever 404. Serving the
 *   trained surrogates to the browser needs a backend endpoint that takes
 *   `{k, E, alpha, phi, nu}`; until then the answer here is the closed form.
 */

/**
 * Faixas físicas aceitas por parâmetro (mesmos limites do modelo confinado em
 * `confined-consolidation.ts`). Validar aqui é o que transforma um HTTP 500
 * genérico — "Invalid poroelastic material" — numa 422 que diz QUAL valor está
 * fora e qual é o intervalo aceito.
 */
const PARAM_RULES: {
  key: "k" | "E" | "alpha" | "phi" | "nu";
  label: string;
  unit: string;
  min: number;
  max: number;
  minInclusive?: boolean;
  maxInclusive?: boolean;
}[] = [
  // k > 0: com permeabilidade nula o tempo de consolidação diverge e a
  // resposta sairia com um Infinity serializado como null.
  { key: "k", label: "permeability (k)", unit: "m²", min: 0, max: 1, maxInclusive: true },
  { key: "E", label: "Young's modulus (E)", unit: "Pa", min: 0, max: 1e13 },
  { key: "alpha", label: "Biot coefficient (alpha)", unit: "dimensionless", min: 0, max: 1, minInclusive: true, maxInclusive: true },
  { key: "phi", label: "porosity (phi)", unit: "dimensionless", min: 0, max: 1 },
  { key: "nu", label: "Poisson's ratio (nu)", unit: "dimensionless", min: -1, max: 0.5 },
];

function validationError(body: Record<string, unknown>): string | null {
  for (const rule of PARAM_RULES) {
    const value = body[rule.key];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return `${rule.label} must be a finite number in ${rule.unit}; received ${JSON.stringify(value)}.`;
    }
    const belowMin = rule.minInclusive ? value < rule.min : value <= rule.min;
    const aboveMax = rule.maxInclusive ? value > rule.max : value >= rule.max;
    if (belowMin || aboveMax) {
      const lo = rule.minInclusive ? `${rule.min} <=` : `${rule.min} <`;
      const hi = rule.maxInclusive ? `<= ${rule.max}` : `< ${rule.max}`;
      return `${rule.label} = ${value} is outside the supported range (${lo} value ${hi}, in ${rule.unit}).`;
    }
  }
  return null;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { status: "error", message: "Request body must be a JSON object with k, E, alpha, phi and nu." },
        { status: 400 },
      );
    }
    const { k, E, alpha, phi, nu } = body;

    if (k == null || E == null || alpha == null || phi == null || nu == null) {
      return NextResponse.json(
        {
          status: "error",
          message: "Missing required parameters: k, E, alpha, phi, nu",
        },
        { status: 400 },
      );
    }

    const invalid = validationError(body);
    if (invalid) {
      return NextResponse.json({ status: "error", message: invalid }, { status: 422 });
    }

    // ── Real analytical Terzaghi physics (closed-form) ────────────────────
    // Same constants/derivation as terzaghi-solver.ts (single source of truth).
    const s = analyticalScalars({
      young_modulus: E,
      poisson_ratio: nu,
      permeability: k,
      biot_coefficient: alpha,
      porosity: phi,
    });

    const values: Record<string, number> = {
      max_displacement: parseFloat(s.max_displacement.toFixed(10)),
      max_pressure: parseFloat(s.max_pressure.toFixed(2)),
      consolidation_time: parseFloat(s.consolidation_time.toFixed(4)),
    };

    return NextResponse.json({
      status: "ok",
      input: { k, E, alpha, phi, nu },
      predictions: {
        analytical_terzaghi: {
          values,
        },
      },
      message:
        "Prediction using analytical Terzaghi physics (ML surrogate models require the Python backend).",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Prediction failed";
    // Um material rejeitado pelo modelo físico é entrada inválida (422), não
    // uma falha do servidor (500).
    const isValidation = /Invalid poroelastic material|must be positive/i.test(message);
    return NextResponse.json(
      { status: "error", message },
      { status: isValidation ? 422 : 500 },
    );
  }
}
