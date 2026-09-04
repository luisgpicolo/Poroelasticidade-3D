"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import React, { useState } from "react";
import { WebSocketProvider } from "@/components/providers/websocket-provider";
import { NotificationToastContainer, useToasts } from "@/components/notification-toast";
import { useNotifications } from "@/hooks/use-notifications";
import { ErrorBoundary } from "@/components/error-boundary";
import { DeploymentModeProvider } from "@/components/deployment-mode";

/* ── Providers ── */

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <DeploymentModeProvider>
          <WebSocketProvider>
            <ErrorBoundary name="Page Content">{children}</ErrorBoundary>
            <ErrorBoundary name="Notifications" fallback={null}>
              <NotificationToasts />
            </ErrorBoundary>
          </WebSocketProvider>
        </DeploymentModeProvider>
      </QueryClientProvider>
    </MotionConfig>
  );
}

/** Inner component that connects to notification WebSocket and renders toasts */
function NotificationToasts() {
  const { toasts, showToast, dismissToast } = useToasts();
  useNotifications(showToast);

  return (
    <NotificationToastContainer toasts={toasts} onDismiss={dismissToast} />
  );
}
