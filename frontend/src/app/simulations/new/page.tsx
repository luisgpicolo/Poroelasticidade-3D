"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Redirects to the unified Solver page.
 * The FEniCSx Solver page (/solver) is the single entry point for creating
 * and running new simulations with full 3D visualization.
 */
export default function NewSimulationRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/solver");
  }, [router]);

  return (
    <div className="flex h-full items-center justify-center text-secondary">
      Redirecionando para o Solver...
    </div>
  );
}
