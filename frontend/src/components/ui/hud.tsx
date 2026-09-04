"use client";

import type { ReactNode, HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/* ── Rótulo de instrumento: mono, caixa alta, tracking largo ── */

export function MicroLabel({
  children,
  className,
  ...rest
}: { children: ReactNode } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      {...rest}
      className={cn("font-mono uppercase text-tertiary", className)}
      style={{
        fontSize: "var(--text-2xs)",
        letterSpacing: "var(--tracking-hud)",
        ...rest.style,
      }}
    >
      {children}
    </span>
  );
}

/* ── Texto sobre o campo 3D ── */

type Tone = "primary" | "secondary" | "tertiary";
const TONE: Record<Tone, string> = {
  primary: "text-primary",
  secondary: "text-secondary",
  tertiary: "text-tertiary",
};

export function HudText({
  children,
  tone = "primary",
  as: As = "span",
  className,
  ...rest
}: {
  children: ReactNode;
  tone?: Tone;
  as?: "span" | "p" | "div" | "h1" | "h2";
} & HTMLAttributes<HTMLElement>) {
  return (
    <As {...rest} className={cn("hud", TONE[tone], className)}>
      {children}
    </As>
  );
}

/* ── Leitura de canal: rótulo + número mono + unidade separada ── */

type ReadTone = "accent" | "neutral" | "success" | "warm";
const READ_TONE: Record<ReadTone, string> = {
  accent: "text-accent",
  neutral: "text-primary",
  success: "text-success",
  warm: "text-accent-warm",
};

export function ChannelReadout({
  label,
  value,
  unit,
  tone = "neutral",
  align = "left",
}: {
  label: string;
  value: string;
  unit?: string;
  tone?: ReadTone;
  align?: "left" | "right";
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-0.5",
        align === "right" ? "items-end" : "items-start",
      )}
    >
      <MicroLabel>{label}</MicroLabel>
      <div className="flex items-baseline gap-1.5">
        <span
          className={cn("hud font-mono tabular-nums", READ_TONE[tone])}
          style={{ fontSize: "var(--text-lg)" }}
        >
          {value}
        </span>
        {unit ? (
          <span
            className="hud font-mono text-disabled"
            style={{ fontSize: "var(--text-xs)" }}
          >
            {unit}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/* ── Superfície de vidro: tudo que flutua sobre o campo ── */

export function GlassPanel({
  children,
  className,
  as: As = "div",
  ...rest
}: {
  children: ReactNode;
  as?: "div" | "aside" | "section";
} & HTMLAttributes<HTMLElement>) {
  return (
    <As
      {...rest}
      className={cn("glass rounded-lg", className)}
    >
      {children}
    </As>
  );
}
