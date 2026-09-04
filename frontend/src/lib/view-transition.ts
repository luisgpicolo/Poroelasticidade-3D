type StartViewTransition = (cb: () => void) => { finished: Promise<void> };

/**
 * Envolve uma navegação numa View Transition quando o navegador suporta e o
 * usuário não pediu menos movimento. Sem flag experimental do Next: o
 * next.config.ts já usa uma função webpack customizada e não vale o risco de
 * interação (ver spec §3.4, plano B).
 */
export function navigateWithTransition(run: () => void): void {
  const reduced =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const start = (document as Document & {
    startViewTransition?: StartViewTransition;
  }).startViewTransition;

  if (reduced || typeof start !== "function") {
    run();
    return;
  }
  start.call(document, run);
}
