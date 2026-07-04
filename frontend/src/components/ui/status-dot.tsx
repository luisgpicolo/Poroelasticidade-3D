import { type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type StatusKind =
  | "completed"
  | "running"
  | "pending"
  | "failed"
  | "queued"
  | "created";

const STATUS_META: Record<StatusKind, { color: string; label: string }> = {
  completed: { color: "var(--status-success)", label: "Concluída" },
  running: { color: "var(--status-running)", label: "Executando" },
  pending: { color: "var(--status-pending)", label: "Pendente" },
  failed: { color: "var(--status-error)", label: "Falhou" },
  queued: { color: "var(--status-queued)", label: "Na fila" },
  created: { color: "var(--text-tertiary)", label: "Criada" },
};

function statusColor(status: string): string {
  return STATUS_META[status as StatusKind]?.color ?? "var(--text-tertiary)";
}

function statusLabel(status: string): string {
  return STATUS_META[status as StatusKind]?.label ?? status;
}

interface StatusDotProps extends HTMLAttributes<HTMLSpanElement> {
  status: StatusKind | (string & Record<never, never>);
  showLabel?: boolean;
}

function StatusDot({
  status,
  showLabel = true,
  className,
  ...props
}: StatusDotProps) {
  const color = statusColor(status);
  const running = status === "running";
  return (
    <span
      className={cn("inline-flex items-center gap-2", className)}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-2 w-2 shrink-0 rounded-full",
          running && "animate-[breathing-dot_2s_ease-in-out_infinite]"
        )}
        style={{ backgroundColor: color, color }}
      />
      {showLabel && (
        <span className="font-mono text-[11px] uppercase tracking-[var(--tracking-label,0.08em)] text-[color:var(--text-secondary)]">
          {statusLabel(status)}
        </span>
      )}
    </span>
  );
}

export { StatusDot, STATUS_META, statusColor, statusLabel };
export type { StatusDotProps, StatusKind };
