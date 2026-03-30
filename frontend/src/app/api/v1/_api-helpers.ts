/**
 * Shared API helpers for all /api/v1/ routes.
 *
 * Provides a unified dual-mode pattern:
 *   1. If BACKEND_URL is set -> proxy requests to the FastAPI backend
 *   2. If not set (Vercel) -> routes fall back to in-memory stores / analytical solvers
 *
 * No filesystem access, no child_process, no Python dependencies.
 */

/**
 * Returns the BACKEND_URL environment variable, or null if not set.
 * When null, routes should use in-memory stores instead of proxying.
 */
export function getBackendUrl(): string | null {
  return process.env.BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL || null;
}

/**
 * Detects whether the application is running on Vercel's serverless platform.
 * Useful for adjusting behaviour (e.g. shorter timeouts, no background tasks).
 */
export function isVercelEnvironment(): boolean {
  return (
    !!process.env.VERCEL ||
    !!process.env.VERCEL_ENV ||
    !!process.env.VERCEL_URL
  );
}

/**
 * Proxy a request to the FastAPI backend.
 *
 * @param path  - The backend API path (e.g. "/api/v1/simulations")
 * @param options - Fetch options (method, body, headers)
 * @returns The backend Response, or null if no backend is configured or unreachable.
 */
export async function proxyToBackend(
  path: string,
  options: {
    method?: string;
    body?: string | null;
    headers?: Record<string, string>;
  } = {},
): Promise<Response | null> {
  const backendUrl = getBackendUrl();
  if (!backendUrl) return null;

  const url = `${backendUrl}${path}`;
  const { method = "GET", body = null, headers = {} } = options;

  try {
    const resp = await fetch(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "true",
        ...headers,
      },
      body,
    });

    return resp;
  } catch (error) {
    // Backend is unreachable -- return null so caller can fall back
    console.error(`Backend proxy error (${url}):`, error);
    return null;
  }
}
