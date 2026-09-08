"use client";

import { useEffect, useRef } from "react";
import { Activity } from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
} from "recharts";
import { ChannelReadout, MicroLabel } from "@/components/ui/hud";
import { ConnectionStatus } from "@/components/connection-status";
import type { ConnectionState } from "@/types/websocket";
import type { SimStatus } from "@/types/solver";
import { cn } from "@/lib/utils";
import { Panel } from "./config-panel";

/* ── Formatadores ────────────────────────────────────────────────────────── */

/** Segundos decorridos → "mm:ss.d", largura estável (leitura não pula). */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, seconds);
  const mm = Math.floor(s / 60);
  const rest = s - mm * 60;
  const ss = Math.floor(rest);
  const tenth = Math.floor((rest - ss) * 10);
  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}.${tenth}`;
}

export type SolverTone = "warm" | "success" | "muted";

/** Rótulo + tom do distintivo do solver que produziu (ou produz) o resultado. */
export function formatSolverType(type: string): { label: string; tone: SolverTone } {
  if (type === "analytical_terzaghi" || type?.includes("terzaghi") || type?.includes("analytical")) {
    return { label: "Analytical Solution (Terzaghi)", tone: "warm" };
  }
  if (type?.includes("fenicsx") || type?.includes("fem") || type?.includes("FEM")) {
    return { label: "FEM Real (FEniCSx)", tone: "success" };
  }
  return { label: type || "Unknown", tone: "muted" };
}

const BADGE_TONE: Record<SolverTone, string> = {
  warm: "text-warning border-[color-mix(in_srgb,var(--status-warning)_28%,transparent)] bg-[color-mix(in_srgb,var(--status-warning)_10%,transparent)]",
  success:
    "text-success border-[color-mix(in_srgb,var(--status-success)_28%,transparent)] bg-[color-mix(in_srgb,var(--status-success)_10%,transparent)]",
  muted: "text-tertiary border-subtle",
};

type LogLevel = "info" | "step" | "warn" | "error" | "meta";

/** Classifica uma linha crua de log em nível + etiqueta. */
export function classifyLogLine(line: string): { level: LogLevel; label: string } {
  if (line.startsWith("#") || line.startsWith("━") || line.trim() === "") {
    return { level: "meta", label: "····" };
  }
  if (line.includes("[ERROR]") || line.includes("ERROR")) return { level: "error", label: "ERROR" };
  if (line.includes("[AVISO]") || line.includes("[WARNING]") || line.includes("[WS ERROR]")) return { level: "warn", label: "WARNING" };
  if (line.startsWith("[STEP")) return { level: "step", label: "STEP" };
  if (line.includes("completa") || line.includes("Completed") || line.includes("completo")) {
    return { level: "info", label: "OK" };
  }
  return { level: "info", label: "INFO" };
}

const LOG_CHIP: Record<LogLevel, string> = {
  meta: "",
  error: "text-error bg-[color-mix(in_srgb,var(--status-error)_12%,transparent)]",
  warn: "text-warning bg-[color-mix(in_srgb,var(--status-warning)_12%,transparent)]",
  step: "text-accent bg-[color-mix(in_srgb,var(--accent-primary)_12%,transparent)]",
  info: "text-tertiary bg-[color-mix(in_srgb,var(--text-tertiary)_12%,transparent)]",
};

const LOG_TEXT: Record<LogLevel, string> = {
  meta: "text-disabled",
  error: "text-secondary",
  warn: "text-secondary",
  step: "text-accent",
  info: "text-secondary",
};

/* ── Gauge segmentado ────────────────────────────────────────────────────── */

const TRACK_CLASS =
  "h-2.5 rounded-sm border border-subtle bg-[repeating-linear-gradient(90deg,var(--bg-elevated)_0,var(--bg-elevated)_4px,transparent_4px,transparent_6px)]";

function SegmentedGauge({ progress, completed }: { progress: number; completed: boolean }) {
  const pct = Math.max(0, Math.min(100, progress));
  return (
    <div className="mb-4">
      <div className="mb-1.5 flex items-center justify-between">
        <MicroLabel>Progress</MicroLabel>
        <span
          className={cn(
            "font-mono text-[length:var(--text-xl)] tabular-nums",
            completed ? "text-success" : "text-primary",
          )}
        >
          {pct.toFixed(0)}%
        </span>
      </div>
      <div className={cn(TRACK_CLASS, "relative overflow-hidden")}>
        <div
          className={cn(
            "absolute inset-0 transition-[width] duration-300",
            completed
              ? "bg-[repeating-linear-gradient(90deg,var(--status-success)_0,var(--status-success)_4px,transparent_4px,transparent_6px)]"
              : "bg-[repeating-linear-gradient(90deg,var(--accent-primary)_0,var(--accent-primary)_4px,transparent_4px,transparent_6px)]",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function HostedComputingGauge() {
  return (
    <div className="mb-4" role="status" aria-live="polite">
      <div className="mb-1.5 flex items-center justify-between">
        <MicroLabel>Hosted computation</MicroLabel>
        <span className="font-mono text-[length:var(--text-sm)] text-running">Computing on server</span>
      </div>
      <div className={cn(TRACK_CLASS, "relative overflow-hidden")} aria-hidden="true">
        <div className="absolute inset-y-0 w-1/3 bg-[linear-gradient(90deg,transparent,var(--status-running),transparent)] animate-[hosted-solver-sweep_1.4s_ease-in-out_infinite]" />
      </div>
      <p className="mt-1.5 text-[length:var(--text-xs)] text-tertiary">
        Progress is returned when the server calculation completes.
      </p>
      <style>{`@keyframes hosted-solver-sweep { from { transform: translateX(-130%); } to { transform: translateX(430%); } }`}</style>
    </div>
  );
}

/* ── Régua de leituras ───────────────────────────────────────────────────── */

function ReadoutRuler({
  step,
  elapsed,
  solver,
  tone,
}: {
  step: string;
  elapsed: string;
  solver: string;
  tone: "neutral" | "success" | "muted";
}) {
  const readTone = tone === "success" ? "success" : "neutral";
  return (
    <div className="mb-4 grid grid-cols-3 rounded-sm border border-subtle">
      <div className="px-3 py-2">
        <ChannelReadout label="Step" value={step} tone={tone === "muted" ? "neutral" : readTone} />
      </div>
      <div className="border-l border-subtle px-3 py-2">
        <ChannelReadout label="Time" value={elapsed} tone={tone === "muted" ? "neutral" : readTone} />
      </div>
      <div className="border-l border-subtle px-3 py-2">
        <ChannelReadout label="Solver" value={solver} tone={tone === "success" ? "success" : "neutral"} />
      </div>
    </div>
  );
}

/* ── Console de instrumento ──────────────────────────────────────────────── */

function LogConsole({ lines, running }: { lines: string[]; running: boolean }) {
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [lines]);

  return (
    <div className="relative">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-10 h-4 rounded-t-sm bg-[linear-gradient(var(--bg-viewport),transparent)]"
      />
      <div
        ref={logRef}
        role="log"
        aria-label="Solver console"
        className={cn(
          "overflow-y-auto rounded-sm border border-subtle bg-base/70 py-2.5",
          "font-mono text-[length:var(--text-xs)] leading-[1.7] transition-[max-height] duration-200",
          running ? "max-h-[320px]" : "max-h-[240px]",
        )}
      >
        {lines.map((line, i) => {
          const { level, label } = classifyLogLine(line);
          const isLast = i === lines.length - 1;
          return (
            <div key={i} className="flex items-baseline gap-2 pr-3">
              <span className="w-[34px] shrink-0 border-r border-subtle pr-2 text-right text-[length:var(--text-2xs)] text-disabled tabular-nums select-none">
                {String(i + 1).padStart(3, "0")}
              </span>
              <span
                className={cn(
                  "w-12 shrink-0 rounded-sm py-px text-center text-[length:var(--text-2xs)] font-semibold tracking-[0.04em]",
                  LOG_CHIP[level],
                )}
              >
                {level === "meta" ? "" : label}
              </span>
              <span className={cn("break-words", LOG_TEXT[level])}>
                {line || " "}
                {isLast && running && (
                  <span className="ml-px inline-block animate-pulse text-accent">
                    ▮
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── Convergência ────────────────────────────────────────────────────────── */

function ConvergencePlot({
  data,
  tolerance,
  running,
}: {
  data: Array<{ step: number; residual: number }>;
  tolerance: number;
  running: boolean;
}) {
  const axisTick = { fill: "var(--text-tertiary)", fontSize: 10, fontFamily: "var(--font-mono)" };
  const axisLine = { stroke: "var(--border-subtle)" };
  return (
    <div className="mb-4">
      <div className="mb-2 flex items-center gap-1.5">
        {running && (
          <span
            aria-hidden="true"
            className="h-[7px] w-[7px] rounded-full bg-running animate-[pulse-dot_1.4s_ease-in-out_infinite]"
          />
        )}
        <MicroLabel>Convergence · residual</MicroLabel>
      </div>
      <div className="h-[120px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 4, right: 12, bottom: 16, left: 16 }}>
            <defs>
              <linearGradient id="conv-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--accent-primary)" stopOpacity={0.25} />
                <stop offset="100%" stopColor="var(--accent-primary)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border-subtle)" />
            <XAxis dataKey="step" tick={axisTick} axisLine={axisLine} tickLine={axisLine} label={{ value: "Solver step (count)", position: "insideBottom", offset: -8, fill: "var(--text-tertiary)", fontSize: 9, fontFamily: "var(--font-mono)" }} />
            <YAxis
              scale="log"
              domain={["auto", "auto"]}
              tick={axisTick}
              axisLine={axisLine}
              tickLine={axisLine}
              tickFormatter={(v: number) => (v != null && isFinite(v) && v > 0 ? v.toExponential(0) : "0")}
              label={{ value: "Residual (dimensionless)", angle: -90, position: "insideLeft", offset: 3, fill: "var(--text-tertiary)", fontSize: 9, fontFamily: "var(--font-mono)" }}
            />
            {tolerance > 0 && (
              <ReferenceLine
                y={tolerance}
                stroke="var(--accent-warm)"
                strokeDasharray="4 3"
                strokeWidth={1}
                label={{
                  value: "tol",
                  position: "insideTopRight",
                  fill: "var(--accent-warm)",
                  fontSize: 9,
                  fontFamily: "var(--font-mono)",
                }}
              />
            )}
            <Tooltip
              cursor={{ stroke: "var(--accent-primary)", strokeOpacity: 0.3 }}
              contentStyle={{
                background: "var(--bg-overlay)",
                border: "1px solid var(--border-subtle)",
                borderRadius: 4,
                fontSize: 11,
                fontFamily: "var(--font-mono)",
                color: "var(--text-primary)",
              }}
              formatter={(value: number) => [
                value != null && isFinite(value) ? value.toExponential(2) : "N/A",
                "Residual",
              ]}
              labelFormatter={(label: number) => `Step ${label}`}
            />
            <Area
              type="monotone"
              dataKey="residual"
              stroke="var(--accent-primary)"
              strokeWidth={1.5}
              fill="url(#conv-fill)"
              dot={false}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   Leitura de status
   ═══════════════════════════════════════════════════════════════════════════ */

export function StatusReadout({
  status,
  progress,
  elapsed,
  currentStep,
  totalSteps,
  solverType,
  logLines,
  convergence,
  tolerance,
  connectionState,
  isPolling,
  errorMsg,
}: {
  status: SimStatus;
  progress: number;
  elapsed: number;
  currentStep: number;
  totalSteps: number;
  solverType: string;
  logLines: string[];
  convergence: Array<{ step: number; residual: number }>;
  tolerance: number;
  connectionState: ConnectionState;
  isPolling: boolean;
  errorMsg: string | null;
}) {
  const badge = formatSolverType(solverType);
  const live = status === "running" || status === "completed";
  const hostedAnalyticalRunning = status === "running" && (solverType === "analytical_terzaghi" || solverType.includes("terzaghi") || solverType.includes("analytical"));

  return (
    <Panel title="Simulation Status" icon={<Activity size={16} className="text-tertiary" />}>
      {solverType && (
        <div className="mb-4 flex justify-end">
          <span
            className={cn(
              "rounded-md border px-2.5 py-0.5 text-[length:var(--text-xs)] font-semibold",
              BADGE_TONE[badge.tone],
            )}
          >
            {badge.label}
          </span>
        </div>
      )}

      {status === "idle" && (
        <>
          <div className="mb-4">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-[7px] w-[7px] rounded-full bg-accent-warm animate-[breathing-dot_2s_ease-in-out_infinite]"
                />
                <MicroLabel className="text-accent-warm">Standby</MicroLabel>
              </span>
              <span className="font-mono text-[length:var(--text-xl)] text-disabled tabular-nums">
                —
              </span>
            </div>
            <div className={TRACK_CLASS} />
          </div>
          <ReadoutRuler step="—" elapsed="—" solver="—" tone="muted" />
        </>
      )}

      {live && (
        <>
          {status === "running" && (
            <div className="mb-2.5 flex items-center gap-3">
              <ConnectionStatus
                state={connectionState}
                label={
                  connectionState === "connected"
                    ? isPolling
                      ? "Polling (fallback)"
                      : "WebSocket"
                    : undefined
                }
                size={7}
              />
            </div>
          )}

          {hostedAnalyticalRunning ? <HostedComputingGauge /> : <SegmentedGauge progress={progress} completed={status === "completed"} />}

          <ReadoutRuler
            step={`${currentStep}/${totalSteps}`}
            elapsed={formatElapsed(elapsed)}
            solver={solverType ? (solverType.includes("terzaghi") ? "Analytical" : "FEniCSx") : "—"}
            tone={status === "completed" ? "success" : solverType ? "neutral" : "muted"}
          />

          {convergence.length > 1 && (
            <ConvergencePlot
              data={convergence}
              tolerance={tolerance}
              running={status === "running"}
            />
          )}

          <LogConsole lines={logLines} running={status === "running"} />
        </>
      )}

      {status === "error" && (
        <>
          <div className="rounded-md border border-dashed border-default p-5 text-center text-[length:var(--text-base)] text-error">
            {errorMsg || "Simulation error. Check the logs above."}
          </div>
          <LogConsole lines={logLines} running={false} />
        </>
      )}
    </Panel>
  );
}
