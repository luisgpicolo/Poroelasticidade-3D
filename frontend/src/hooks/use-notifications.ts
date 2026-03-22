"use client";

import { useCallback, useRef } from "react";
import { useWebSocket } from "./use-websocket";
import { useNotificationStore } from "@/lib/stores/notification-store";
import { getWsUrl } from "@/lib/api-client";
import type { ConnectionState, WSMessage, NotificationPayload } from "@/types/websocket";

interface UseNotificationsReturn {
  /** All notifications */
  notifications: NotificationPayload[];
  /** Number of unread */
  unreadCount: number;
  /** WebSocket connection state */
  connectionState: ConnectionState;
  /** Mark a notification as read */
  markRead: (id: string) => void;
  /** Mark all as read */
  markAllRead: () => void;
  /** Remove a notification */
  remove: (id: string) => void;
  /** Clear all */
  clearAll: () => void;
}

/** Callback to invoke when a toast-worthy notification arrives */
type ToastCallback = (notification: NotificationPayload) => void;

/**
 * Global notification system via WebSocket.
 * Receives system notifications (simulation_complete, simulation_error, model_trained)
 * and stores them in Zustand for persistence across components.
 */
export function useNotifications(
  onToast?: ToastCallback
): UseNotificationsReturn {
  const store = useNotificationStore();
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;

  const wsBase = getWsUrl();
  const wsUrl = wsBase ? `${wsBase}/ws/notifications` : null;

  const handleMessage = useCallback(
    (message: WSMessage) => {
      if (message.type === "notification") {
        const payload = message.payload as NotificationPayload;
        // Ensure ID and timestamp exist
        const notification: NotificationPayload = {
          ...payload,
          id: payload.id || crypto.randomUUID(),
          timestamp: payload.timestamp || new Date().toISOString(),
          read: false,
        };
        store.addNotification(notification);
        onToastRef.current?.(notification);
      }
    },
    [store]
  );

  const { connectionState } = useWebSocket({
    url: wsUrl,
    autoConnect: !!wsUrl,
    onMessage: handleMessage,
  });

  return {
    notifications: store.notifications,
    unreadCount: store.unreadCount,
    connectionState,
    markRead: store.markRead,
    markAllRead: store.markAllRead,
    remove: store.removeNotification,
    clearAll: store.clearAll,
  };
}
