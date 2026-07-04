"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle, AlertTriangle, XCircle, Info, X } from "lucide-react";
import type { NotificationPayload, NotificationType } from "@/types/websocket";

/* ── Toast configuration per notification type ── */

const TOAST_CONFIG: Record<
  NotificationType,
  { icon: typeof CheckCircle; color: string }
> = {
  simulation_complete: {
    icon: CheckCircle,
    color: "var(--status-success)",
  },
  simulation_error: {
    icon: XCircle,
    color: "var(--status-error)",
  },
  model_trained: {
    icon: CheckCircle,
    color: "var(--status-running)",
  },
  info: {
    icon: Info,
    color: "var(--status-running)",
  },
  warning: {
    icon: AlertTriangle,
    color: "var(--status-warning)",
  },
};

const AUTO_DISMISS_MS = 5_000;

/* ── Single Toast ── */

interface ToastItemProps {
  notification: NotificationPayload;
  onDismiss: (id: string) => void;
}

function ToastItem({ notification, onDismiss }: ToastItemProps) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAtRef = useRef(0);
  const remainingRef = useRef(AUTO_DISMISS_MS);
  const config = TOAST_CONFIG[notification.type] ?? TOAST_CONFIG.info;
  const Icon = config.icon;

  const dismiss = useCallback(() => {
    onDismiss(notification.id);
  }, [notification.id, onDismiss]);

  const startTimer = useCallback(() => {
    startedAtRef.current = Date.now();
    timerRef.current = setTimeout(dismiss, remainingRef.current);
  }, [dismiss]);

  const pauseTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
      remainingRef.current = Math.max(
        0,
        remainingRef.current - (Date.now() - startedAtRef.current),
      );
    }
  }, []);

  useEffect(() => {
    startTimer();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [startTimer]);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, x: 24, scale: 0.98 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, x: 24 }}
      transition={{
        duration: 0.2,
        ease: [0.22, 1, 0.36, 1],
      }}
      className="poro-toast"
      style={{
        position: "relative",
        overflow: "hidden",
        display: "flex",
        alignItems: "flex-start",
        gap: 10,
        padding: "12px 14px",
        background: "var(--bg-elevated, #0a0a0c)",
        border: `1px solid color-mix(in srgb, ${config.color} 20%, transparent)`,
        borderLeft: `3px solid ${config.color}`,
        borderRadius: "var(--radius-md, 6px)",
        boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
        minWidth: 300,
        maxWidth: 420,
        fontFamily: "var(--font-sans)",
        pointerEvents: "auto",
      }}
      role="alert"
      onMouseEnter={pauseTimer}
      onMouseLeave={startTimer}
    >
      <Icon
        size={18}
        style={{ color: config.color, flexShrink: 0, marginTop: 1 }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: "var(--text-primary)",
            marginBottom: 2,
          }}
        >
          {notification.title}
        </div>
        <div
          style={{
            fontSize: 12,
            color: "var(--text-secondary)",
            lineHeight: 1.4,
            wordBreak: "break-word",
          }}
        >
          {notification.message}
        </div>
      </div>
      <button
        onClick={dismiss}
        style={{
          background: "none",
          border: "none",
          color: "var(--text-tertiary)",
          cursor: "pointer",
          padding: 2,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
        }}
        aria-label="Dispensar notificação"
      >
        <X size={14} />
      </button>
      <div
        className="poro-toast-progress"
        aria-hidden="true"
        style={{
          position: "absolute",
          bottom: 0,
          left: 0,
          right: 0,
          height: 2,
          backgroundColor: config.color,
          transformOrigin: "left",
          animation: `poro-toast-progress ${AUTO_DISMISS_MS}ms linear forwards`,
        }}
      />
    </motion.div>
  );
}

/* ── Toast Container ── */

interface NotificationToastContainerProps {
  /** Notifications to show as toasts */
  toasts: NotificationPayload[];
  /** Called when a toast is dismissed */
  onDismiss: (id: string) => void;
}

/**
 * Renders a stack of toast notifications in the top-right corner.
 * Each toast auto-dismisses after 5 seconds, pauses on hover.
 */
export function NotificationToastContainer({
  toasts,
  onDismiss,
}: NotificationToastContainerProps) {
  return (
    <div
      style={{
        position: "fixed",
        top: 16,
        right: 16,
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        pointerEvents: "none",
      }}
    >
      <style>{`
        @keyframes poro-toast-progress {
          from { transform: scaleX(1); }
          to { transform: scaleX(0); }
        }
        .poro-toast:hover .poro-toast-progress {
          animation-play-state: paused;
        }
      `}</style>
      <AnimatePresence>
        {toasts.map((toast) => (
          <ToastItem
            key={toast.id}
            notification={toast}
            onDismiss={onDismiss}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}

/* ── Hook for managing toast state ── */

/**
 * Manages the list of active toasts.
 * Call `showToast(notification)` to display one; it auto-dismisses.
 */
export function useToasts() {
  const [toasts, setToasts] = useState<NotificationPayload[]>([]);

  const showToast = useCallback((notification: NotificationPayload) => {
    setToasts((prev) => [...prev.slice(-4), notification]); // Max 5 visible
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return { toasts, showToast, dismissToast };
}
