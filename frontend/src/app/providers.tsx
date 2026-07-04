"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { WebSocketProvider } from "@/components/providers/websocket-provider";
import { NotificationToastContainer, useToasts } from "@/components/notification-toast";
import { useNotifications } from "@/hooks/use-notifications";
import { ErrorBoundary } from "@/components/error-boundary";
import { DeploymentModeProvider } from "@/components/deployment-mode";

/* ── Sidebar Context ── */

interface SidebarContextValue {
  isCollapsed: boolean;
  toggle: () => void;
}

const SidebarContext = createContext<SidebarContextValue | null>(null);

export function useSidebar(): SidebarContextValue {
  const ctx = useContext(SidebarContext);
  if (!ctx) throw new Error("useSidebar must be used within <Providers>");
  return ctx;
}

const STORAGE_KEY = "poro3d-sidebar-collapsed";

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

  const [isCollapsed, setIsCollapsed] = useState(false);

  // Hydrate from localStorage once on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored === "true") setIsCollapsed(true);
    } catch {
      // SSR or storage unavailable — ignore
    }
  }, []);

  const toggle = useCallback(() => {
    setIsCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <DeploymentModeProvider>
          <WebSocketProvider>
            <SidebarContext.Provider value={{ isCollapsed, toggle }}>
              <ErrorBoundary name="Page Content">
                {children}
              </ErrorBoundary>
              <ErrorBoundary name="Notifications" fallback={null}>
                <NotificationToasts />
              </ErrorBoundary>
            </SidebarContext.Provider>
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
