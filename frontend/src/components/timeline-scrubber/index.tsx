'use client';

import React from 'react';
import {
  SkipBack,
  ChevronLeft,
  Play,
  Pause,
  ChevronRight,
  SkipForward,
} from 'lucide-react';
import {
  describeFrameGap,
  frameAvailability,
  frameCountLabel,
} from '@/lib/frame-budget';
import styles from './styles.module.css';

interface TimelineScrubberProps {
  timeSteps: number[];
  currentStepIndex: number;
  isPlaying: boolean;
  playbackSpeed: number;
  /**
   * Passos de tempo PEDIDOS na configuração. Uma execução completa produz um
   * quadro por passo mais o instante `t = 0`, então `solverSteps + 1` é o
   * tamanho esperado de `timeSteps`. Quando `timeSteps` é menor, o trilho diz
   * a diferença em vez de exibir o número pedido ao lado da contagem real.
   */
  solverSteps?: number;
  /**
   * Frase em PT-BR explicando a lacuna de quadros. Quem monta o trilho conhece
   * a causa; o trilho não. Sem esta prop ele ainda avisa da lacuna, mas diz que
   * o motivo não foi registrado — chutar "densidade da malha" seria afirmar uma
   * mecânica do solver do navegador sobre um resultado que pode ter vindo do
   * backend.
   */
  samplingNotice?: string | null;
  /** Real total simulation time */
  totalTime?: number;
  onStepChange: (index: number) => void;
  onPlayPause: () => void;
  onStepForward: () => void;
  onStepBackward: () => void;
  onSpeedChange: (speed: number) => void;
}

const SPEED_OPTIONS = [1, 2, 5, 10];

/**
 * Time readout in seconds. `t = 0` is an exact instant and reads `0`, not
 * `0.00e+0`; very small or very large values switch to scientific notation so
 * a one-year run does not print `31536000.0000`.
 */
export function formatTime(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  const magnitude = Math.abs(value);
  return magnitude < 0.01 || magnitude >= 1e5 ? value.toExponential(2) : value.toFixed(4);
}

function padFrame(value: number, total: number): string {
  const width = String(total).length;
  return String(value).padStart(width, '0');
}

export default function TimelineScrubber({
  timeSteps,
  currentStepIndex,
  isPlaying,
  playbackSpeed,
  solverSteps,
  samplingNotice,
  totalTime,
  onStepChange,
  onPlayPause,
  onStepForward,
  onStepBackward,
  onSpeedChange,
}: TimelineScrubberProps) {
  const lastIndex = timeSteps.length - 1;
  // Requested steps when known; otherwise the frame intervals (frames − 1).
  const realSteps = solverSteps ?? timeSteps.length - 1;
  const realDt = totalTime && Number.isFinite(totalTime) && realSteps > 0 ? totalTime / realSteps : null;
  const isAtStart = currentStepIndex <= 0;
  const isAtEnd = currentStepIndex >= lastIndex;
  const noSteps = timeSteps.length === 0;
  const currentTime = timeSteps[currentStepIndex];
  const fillPercent = lastIndex > 0 ? (currentStepIndex / lastIndex) * 100 : 0;
  const tickSpacing = lastIndex > 0 ? 100 / lastIndex : 100;

  /**
   * O pedido contra o que existe. Antes o trilho colava ` · 50 passos` na
   * leitura do quadro sempre que os dois divergiam: o número pedido aparecia
   * com a tipografia de uma medição, ao lado de uma contagem de quadros bem
   * menor, sem dizer que eram grandezas diferentes.
   */
  const availability = frameAvailability(solverSteps, timeSteps.length);
  const frameGap =
    samplingNotice !== undefined
      ? samplingNotice
      : describeFrameGap(availability, { reason: 'desconhecida' });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (noSteps) return;
    if (e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      onPlayPause();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (!isAtStart) onStepBackward();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (!isAtEnd) onStepForward();
    }
  };

  // Sem quadro nenhum não há posição a exibir: travessão, nunca `F 00/-1`, que
  // é o que `padFrame` produzia com `lastIndex = -1`. Uma malha de UM quadro
  // rende `F 0/0`, e isso está certo: índice 0 de 0 é medição legítima.
  const frameLabel = noSteps
    ? 'F —/—'
    : `F ${padFrame(currentStepIndex, lastIndex)}/${padFrame(lastIndex, lastIndex)}`;
  const timeLabel =
    currentTime === undefined ? 't = — s' : `t = ${formatTime(currentTime)} s`;

  return (
    <div
      className={styles.container}
      tabIndex={0}
      role="group"
      aria-label="Timeline playback controls"
      onKeyDown={handleKeyDown}
    >
      {/* Controles de transporte */}
      <div className={styles.transportGroup}>
        <TransportButton
          onClick={() => onStepChange(0)}
          disabled={isAtStart || noSteps}
          aria-label="Go to first frame"
        >
          <SkipBack size={16} />
        </TransportButton>

        <TransportButton
          onClick={onStepBackward}
          disabled={isAtStart || noSteps}
          aria-label="Previous frame"
        >
          <ChevronLeft size={16} />
        </TransportButton>

        <TransportButton
          onClick={onPlayPause}
          disabled={noSteps}
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? <Pause size={16} /> : <Play size={16} />}
        </TransportButton>

        <TransportButton
          onClick={onStepForward}
          disabled={isAtEnd || noSteps}
          aria-label="Next frame"
        >
          <ChevronRight size={16} />
        </TransportButton>

        <TransportButton
          onClick={() => onStepChange(lastIndex)}
          disabled={isAtEnd || noSteps}
          aria-label="Go to last frame"
        >
          <SkipForward size={16} />
        </TransportButton>
      </div>

      {/* Leitura LCD do quadro */}
      <span className={`${styles.lcd} ${styles.lcdFrame}`} data-testid="frame-readout">
        {frameLabel}
      </span>

      {/* Lacuna de quadros: o pedido contra o que existe, e a causa */}
      {frameGap !== null && (
        <span
          className={`${styles.lcd} ${styles.lcdSampled}`}
          data-testid="frame-sampling"
          role="note"
          aria-label={frameGap}
          title={frameGap}
        >
          {frameCountLabel(availability)}
        </span>
      )}

      {/* Trilha com marcas por quadro */}
      <div className={styles.trackWrap}>
        <input
          className={styles.range}
          type="range"
          min={0}
          max={lastIndex}
          value={currentStepIndex}
          onChange={(e) => onStepChange(Number(e.target.value))}
          aria-label="Timeline position"
          aria-valuetext={`${frameLabel}, ${timeLabel}`}
          style={
            {
              '--fill-percent': `${fillPercent}%`,
              '--tick-spacing': `${tickSpacing}%`,
            } as React.CSSProperties
          }
        />
      </div>

      {/* Leitura LCD do tempo */}
      <span className={`${styles.lcd} ${styles.lcdTime}`} data-testid="time-readout">
        {timeLabel}
      </span>

      {/* dt real do solver, não o dt do quadro de visualização */}
      {realDt !== null && (
        <span className={`${styles.lcd} ${styles.lcdDt}`}>
          dt = {formatTime(realDt)} s
        </span>
      )}

      {/* Velocidade segmentada */}
      <div className={styles.speedGroup} role="group" aria-label="Playback speed">
        {SPEED_OPTIONS.map((s) => {
          const active = playbackSpeed === s;
          return (
            <button
              key={s}
              type="button"
              onClick={() => onSpeedChange(s)}
              className={`${styles.speedButton}${active ? ` ${styles.speedButtonActive}` : ''}`}
              aria-label={`Speed ${s} times`}
              aria-pressed={active}
            >
              ×{s}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---- Botão de transporte ---- */

function TransportButton({
  onClick,
  disabled,
  children,
  ...rest
}: {
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'disabled' | 'children'>) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={styles.transportButton}
      {...rest}
    >
      {children}
    </button>
  );
}
