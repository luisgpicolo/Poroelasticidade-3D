"use client";

/**
 * Seletor de campo e zoom — a coluna de controles à direita da abertura.
 *
 * O dono pediu: "um seletor à direita, clicável, que troca o reservatório real
 * em cena, com os mesmos efeitos, e zoom para aproximar/afastar."
 *
 * Padrão de acessibilidade: `radiogroup` com tabulação móvel, e não uma pilha
 * de botões. Cinco botões independentes põem cinco paradas na ordem de
 * tabulação para escolher UMA coisa, e não anunciam "3 de 5". O grupo tem uma
 * parada só; setas andam entre as opções, Home/End vão às pontas.
 */

import { Minus, Plus } from "lucide-react";
import { useCallback, useRef } from "react";

import { HERO_FIELDS, type HeroFieldId } from "./fields";
import { MicroLabel } from "@/components/ui/hud";
import { cn } from "@/lib/utils";

/** Alvo mínimo de toque (DESIGN.md §6.6). Vale para as opções e para o zoom. */
const ALVO = "min-h-[44px]";

const FOCO =
  "focus-visible:outline-2 focus-visible:outline-offset-2 " +
  "focus-visible:outline-[color:var(--accent-primary)]";

export interface FieldSelectorProps {
  value: HeroFieldId;
  onChange: (id: HeroFieldId) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  /** Desliga os botões de zoom nos extremos — sem mentir que ainda dá para ir. */
  canZoomIn: boolean;
  canZoomOut: boolean;
}

export function FieldSelector({
  value,
  onChange,
  onZoomIn,
  onZoomOut,
  canZoomIn,
  canZoomOut,
}: FieldSelectorProps) {
  const groupRef = useRef<HTMLDivElement>(null);

  /**
   * Setas andam pela lista e **movem o foco junto**. Mover a seleção sem mover
   * o foco deixaria o leitor de tela anunciando a opção antiga.
   */
  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const teclas = ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"];
      if (!teclas.includes(event.key)) return;
      event.preventDefault();

      const atual = HERO_FIELDS.findIndex((f) => f.id === value);
      const ultimo = HERO_FIELDS.length - 1;
      let proximo = atual;
      if (event.key === "Home") proximo = 0;
      else if (event.key === "End") proximo = ultimo;
      else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
        proximo = atual >= ultimo ? 0 : atual + 1;
      } else {
        proximo = atual <= 0 ? ultimo : atual - 1;
      }

      const alvo = HERO_FIELDS[proximo];
      onChange(alvo.id);
      groupRef.current
        ?.querySelector<HTMLButtonElement>(`[data-field-id="${alvo.id}"]`)
        ?.focus();
    },
    [onChange, value],
  );

  return (
    <div className="pointer-events-auto flex flex-col items-stretch gap-3">
      <MicroLabel id="hero-field-selector-label">Campo em cena</MicroLabel>

      <div
        ref={groupRef}
        role="radiogroup"
        aria-labelledby="hero-field-selector-label"
        onKeyDown={onKeyDown}
        className="flex flex-col items-stretch gap-1"
      >
        {HERO_FIELDS.map((field) => {
          const selecionado = field.id === value;
          return (
            <button
              key={field.id}
              type="button"
              role="radio"
              data-field-id={field.id}
              aria-checked={selecionado}
              // Tabulação móvel: uma parada para o grupo inteiro.
              tabIndex={selecionado ? 0 : -1}
              onClick={() => onChange(field.id)}
              data-liquid=""
              className={cn(
                ALVO,
                FOCO,
                "flex cursor-pointer items-center gap-2 rounded-md px-3 text-left",
                "transition-colors duration-150",
                selecionado
                  ? "bg-accent-subtle text-primary"
                  : "text-tertiary hover:text-secondary",
              )}
            >
              {/* Marcador de seleção: forma, não só cor — daltonismo não deve
                  custar a leitura de qual campo está em cena. */}
              <span
                aria-hidden="true"
                className={cn(
                  "h-1.5 w-1.5 shrink-0 rounded-full transition-opacity duration-150",
                  selecionado ? "bg-accent opacity-100" : "bg-current opacity-30",
                )}
              />
              <span className="text-[length:var(--text-sm)] leading-tight">
                {field.name}
              </span>
            </button>
          );
        })}
      </div>

      <div
        role="group"
        aria-label="Aproximar e afastar o campo"
        className="flex items-center gap-1"
      >
        <ZoomButton
          label="Afastar o campo"
          onClick={onZoomOut}
          disabled={!canZoomOut}
          icon={<Minus size={15} aria-hidden="true" />}
        />
        <ZoomButton
          label="Aproximar o campo"
          onClick={onZoomIn}
          disabled={!canZoomIn}
          icon={<Plus size={15} aria-hidden="true" />}
        />
      </div>
    </div>
  );
}

function ZoomButton({
  label,
  onClick,
  disabled,
  icon,
}: {
  label: string;
  onClick: () => void;
  disabled: boolean;
  icon: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      data-liquid=""
      className={cn(
        ALVO,
        FOCO,
        "flex w-11 cursor-pointer items-center justify-center rounded-md",
        "text-tertiary transition-colors duration-150 hover:text-primary",
        "disabled:cursor-not-allowed disabled:text-disabled disabled:hover:text-disabled",
      )}
    >
      {icon}
    </button>
  );
}
