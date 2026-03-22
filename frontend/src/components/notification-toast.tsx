"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { CheckCircle, AlertTriangle, XCircle, Info, X } from "lucide-react";
import type { NotificationPayload, NotificationType } from "@/types/websocket";

/* ── Toast configuration per notification type ── */

const TOAST_CONFIG: Record<
  NotificationType,
  { icon: typeof CheckCircle; color: string; bgColor: string }
> = {
  simulation_complete: {
    icon: CheckCircle,
    color: "#30a46c",
    bgColor: "rgba(48, 164, 108, 0.08)",
  },
  simulation_error: {
    icon: XCircle,
    color: "#e5484d",
    bgColor: "rgba(229, 72, 77, 0.08)",
  },
  model_trained: {
    icon: CheckCircle,
    color: "#3e63dd",
    bgColor: "rgba(62, 99, 221, 0.08)",
  },
  info: {
    icon: Info,
    color: "#3e63dd",
    bgColor: "rgba(62, 99, 221, 0.08)",
  },
  warning: {
    icon: AlertTriangle,
    color: "#f5a623",
    bgColor: "rgba(245, 166, 35, 0.08)",
  },
};

const AUTO_DISMISS_MS = 5_000;

/* ── Single Toast ── */

interface ToastItemProps {
  notification: NotificationPayload;
  onDismiss: (id: string) => void;
}

function ToastItem({ notification, onDismiss }: ToastItemProps) {
  const [isExiting, setIsExiting] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const config = TOAST_CONFIG[notification.type] ?? TOAST_CONFIG.info;
  const Icon = config.icon;

  const dismiss = useCallback(() => {
    setIsExiting(true);
    setTimeout(() => onDismiss(notification.id), 200);
  }, [notification.id, onDismiss]);

  useEffect(() => {
    timerRef.current = setTimeout(dismiss, AUTO_DISMISS_MS);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [dismiss]);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 10,
        padding: "12px 14px",
        background: "var(--bg-elevated, #1e1e2e)",
        border: `1px solid ${config.color}33`,
        borderLeft: `3px solid ${config.color}`,
        borderRadius: "var(--radius-md, 8px)",
        boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
        minWidth: 300,
        maxWidth: 420,
        fontFamily: "var(--font-sans)",
        opacity: isExiting ? 0 : 1,
        transform: isExiting ? "translateX(100%)" : "translateX(0)",
        transition: "opacity 200ms ease, transform 200ms ease",
      }}
      role="alert"
      onMouseEnter={() => {
        if (timerRef.current) clearTimeout(timerRef.current);
      }}
      onMouseLeave={() => {
        timerRef.current = setTimeout(dismiss, AUTO_DISMISS_MS);
      }}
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
        aria-label="Dismiss notification"
      >
        <X size={14} />
      </button>
    </div>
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
  if (toasts.length === 0) return null;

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
      {toasts.map((toast) => (
        <div key={toast.id} style={{ pointerEvents: "auto" }}>
          <ToastItem notification={toast} onDismiss={onDismiss} />
        </div>
      ))}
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
