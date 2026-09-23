import React from "react";
import { AbsoluteFill } from "remotion";
import { color, font } from "../theme";

export const Placeholder: React.FC<{ label: string }> = ({ label }) => (
  <AbsoluteFill
    style={{ background: color.bg, justifyContent: "center", alignItems: "center", fontFamily: font.mono, color: color.textDim, fontSize: 40 }}
  >
    {label} — em construção
  </AbsoluteFill>
);
