import { forwardRef, type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type CardVariant = "panel" | "readout" | "elevated";

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
  interactive?: boolean;
}

const variantClasses: Record<CardVariant, string> = {
  panel: "bg-[var(--bg-surface)] border-[color:var(--border-subtle)]",
  readout: "bg-[var(--bg-viewport)] border-[color:var(--border-default)]",
  elevated: cn(
    "bg-[var(--bg-elevated)] border-[color:var(--border-default)]",
    "shadow-[var(--surface-inset-light,inset_0_1px_0_rgba(255,255,255,0.03)),var(--shadow-md)]"
  ),
};

const Card = forwardRef<HTMLDivElement, CardProps>(
  ({ className, variant = "panel", interactive = false, ...props }, ref) => {
    return (
      <div
        ref={ref}
        // Cartão clicável carrega a camada FORTE do material (globals.css §9):
        // é superfície, não alvo pequeno — grande o bastante para o realce ter
        // curso, poucas em tela, e é onde o `backdrop-filter` refratando o
        // campo 3D compra alguma coisa. Cartão que não é clicável não recebe
        // material nenhum: o pedido é sobre "lugares onde se pode clicar".
        data-liquid={interactive ? "surface" : undefined}
        className={cn(
          "rounded-[var(--radius-lg)] border p-4",
          variantClasses[variant],
          interactive && "cursor-pointer",
          className
        )}
        {...props}
      />
    );
  }
);

Card.displayName = "Card";

export { Card };
export type { CardProps, CardVariant };
