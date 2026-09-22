import { ELEMENT_TYPES } from "@/types/solver";
import type { DeploymentMode } from "@/components/deployment-mode";

/**
 * Elementos que cada rota de cálculo aceita de fato.
 *
 * O serviço FEM (FEniCSx) resolve Biot com par misto — deslocamento
 * quadrático, pressão linear — e RECUSA tet4/hex8 com 422
 * ("FEM uses quadratic displacement/linear pressure: select Tet10 or
 * Hex27"), em `backend/solver/consolidation.py`. A interface oferecia os
 * quatro em qualquer modo, então dois dos quatro botões levavam a um erro
 * garantido e o "Run All 4 Elements" falhava metade das execuções.
 *
 * No modo analítico hospedado o elemento só escolhe a CONECTIVIDADE de
 * exibição (as mesmas equações 1-D valem para os quatro), então lá os quatro
 * continuam disponíveis — é isso que o modo ensina.
 */
export const FEM_ELEMENT_IDS = ["tet10", "hex27"] as const;

/** `true` quando o modo manda a execução para o serviço FEM externo. */
export function isFemMode(mode: DeploymentMode): boolean {
  return mode !== "cloud";
}

/** Ids de elemento que o modo aceita, na ordem em que a UI os apresenta. */
export function supportedElementIds(mode: DeploymentMode): string[] {
  const all = ELEMENT_TYPES.map((e) => e.id as string);
  return isFemMode(mode) ? all.filter((id) => FEM_ELEMENT_IDS.includes(id as never)) : all;
}

/** `true` se o elemento pode ser executado neste modo. */
export function isElementSupported(mode: DeploymentMode, elementType: string): boolean {
  return supportedElementIds(mode).includes(elementType);
}

/**
 * Motivo em inglês, acionável, quando o elemento escolhido não roda no modo
 * atual — `null` quando roda.
 */
export function unsupportedElementMessage(
  mode: DeploymentMode,
  elementType: string,
): string | null {
  if (isElementSupported(mode, elementType)) return null;
  const label =
    ELEMENT_TYPES.find((e) => e.id === elementType)?.label ?? elementType.toUpperCase();
  return (
    `${label} is not available with the FEM service: it solves Biot with a mixed ` +
    `quadratic-displacement / linear-pressure pair. Select Tet10 or Hex27, or ` +
    `switch Compute mode to Hosted analytical to use this element for display.`
  );
}
