"use client";

import React, { Component, type ErrorInfo, type ReactNode } from "react";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Custom fallback UI rendered when an error is caught. */
  fallback?: ReactNode | ((error: Error, reset: () => void) => ReactNode);
  /** Callback fired when the user clicks "Try Again". */
  onReset?: () => void;
  /** Optional label shown in the default error UI (e.g. "3D Viewer"). */
  name?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error(
      `[ErrorBoundary${this.props.name ? ` - ${this.props.name}` : ""}] Caught error:`,
      error,
      errorInfo,
    );
  }

  private handleReset = () => {
    this.props.onReset?.();
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { fallback } = this.props;
    const error = this.state.error!;

    // Custom fallback — render-prop style
    if (typeof fallback === "function") {
      return fallback(error, this.handleReset);
    }

    // Custom fallback — static ReactNode
    if (fallback !== undefined) {
      return fallback;
    }

    // Default error UI
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          minHeight: 200,
          padding: 32,
          width: "100%",
          height: "100%",
        }}
      >
        <div
          style={{
            textAlign: "center",
            maxWidth: 480,
            padding: 24,
            borderRadius: 12,
            backgroundColor: "var(--bg-surface, #111118)",
            border: "1px solid var(--border-subtle, #1e1e2a)",
          }}
        >
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: "50%",
              backgroundColor: "rgba(255, 64, 96, 0.1)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              margin: "0 auto 16px",
              fontSize: 22,
            }}
          >
            !
          </div>

          <h3
            style={{
              fontSize: 16,
              fontWeight: 600,
              color: "var(--text-primary, #e0e0e8)",
              margin: "0 0 8px",
            }}
          >
            {this.props.name
              ? `${this.props.name} crashed`
              : "Something went wrong"}
          </h3>

          <p
            style={{
              fontSize: 13,
              color: "var(--text-tertiary, #606070)",
              margin: "0 0 12px",
              lineHeight: 1.5,
              wordBreak: "break-word",
            }}
          >
            {error.message || "An unexpected error occurred."}
          </p>

          <pre
            style={{
              fontSize: 10,
              color: "#ff6b6b",
              background: "rgba(255,0,0,0.05)",
              border: "1px solid rgba(255,0,0,0.15)",
              borderRadius: 6,
              padding: 12,
              margin: "0 0 16px",
              textAlign: "left",
              overflow: "auto",
              maxHeight: 300,
              whiteSpace: "pre-wrap",
              wordBreak: "break-all",
              userSelect: "all",
            }}
          >
            {error.stack || "No stack trace available"}
          </pre>

          <button
            onClick={this.handleReset}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "8px 20px",
              fontSize: 13,
              fontWeight: 500,
              color: "#fff",
              backgroundColor: "var(--accent-primary, #00d4ff)",
              border: "none",
              borderRadius: 6,
              cursor: "pointer",
              transition: "opacity 0.15s",
            }}
            onMouseEnter={(e) =>
              ((e.target as HTMLElement).style.opacity = "0.85")
            }
            onMouseLeave={(e) =>
              ((e.target as HTMLElement).style.opacity = "1")
            }
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
