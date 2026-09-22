import { type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

interface OfflineInstrumentProps extends HTMLAttributes<HTMLDivElement> {
  /** Nome do recurso/canal indisponível (ex.: "Bayesian optimization") */
  resource: string;
  /** Mensagem devolvida pela rota */
  message?: string;
  /** Alternativa disponível, exibida no rodapé */
  alternative?: string;
  /**
   * Rótulo de estado, em maiúsculas.
   *
   * O texto "CHANNEL UNAVAILABLE — 503" era fixo: um 404 de simulação
   * inexistente aparecia anunciado como 503, contradizendo a própria rede. Quem
   * sabe o status é quem chamou; o padrão continua sendo o canal 503.
   */
  label?: string;
}

function OfflineInstrument({
  resource,
  message,
  alternative,
  label = "Channel unavailable — 503",
  className,
  ...props
}: OfflineInstrumentProps) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-col items-start gap-2 rounded-[var(--radius-lg)] border border-dashed border-[color:var(--border-default)] bg-transparent p-5",
        className
      )}
      {...props}
    >
      <span className="inline-flex items-center gap-2">
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-queued)]"
        />
        <span className="font-mono text-[10px] uppercase tracking-[var(--tracking-label,0.08em)] text-[color:var(--text-tertiary)]">
          {label}
        </span>
      </span>
      <span className="text-[13px] font-medium text-[color:var(--text-primary)]">
        {resource}
      </span>
      {message && (
        <p className="text-[12px] leading-[var(--leading-normal,1.5)] text-[color:var(--text-secondary)]">
          {message}
        </p>
      )}
      {alternative && (
        <span className="font-mono text-[11px] text-[color:var(--text-tertiary)]">
          → available: {alternative}
        </span>
      )}
    </div>
  );
}

export { OfflineInstrument };
export type { OfflineInstrumentProps };
