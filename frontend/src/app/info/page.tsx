"use client";

import { InfoReport } from "@/components/info/info-report";
import { useStageIntent } from "@/hooks/use-stage-intent";

export default function InfoPage() {
  useStageIntent({ specimen: "none", hud: "none", surface: "glass-full" });
  return <InfoReport />;
}
