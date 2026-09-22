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

/**
 * Proxy a request and return the backend's PARSED JSON, or null when there is no
 * backend / it is unreachable / it responded with a non-OK status or non-JSON
 * body (e.g. an offline ngrok tunnel's HTML page). This guarantees callers never
 * crash on `response.json()` over HTML — they just fall back to the real
 * in-browser computation. Use this instead of proxyToBackend + response.json().
 */
export async function proxyJson(
  path: string,
  options: { method?: string; body?: string | null; headers?: Record<string, string> } = {},
): Promise<unknown | null> {
  const resp = await proxyToBackend(path, options);
  if (!resp || !resp.ok) return null;
  try {
    return await resp.json();
  } catch {
    return null;
  }
}

/**
 * Proxy a GET and return the backend's JSON **only when it is a real answer**.
 *
 * The solver endpoints of the FastAPI backend now answer 404 for a run Redis
 * does not know, but older builds answered HTTP 200 with
 * `{"status": "not_found"}` — so `resp.ok` alone is not enough to decide that
 * the backend owns the run, and both shapes are treated as "no answer".
 * Forwarding the 200 placeholder let a configured-but-ignorant backend win over
 * the Next.js in-memory store, which is where browser-side runs actually live.
 * Returning `null` here (no backend, unreachable, non-OK, non-JSON, or
 * `not_found`) makes the caller fall back to its own store instead.
 */
export async function proxyRunJson(
  path: string,
  options: { method?: string; body?: string | null; headers?: Record<string, string> } = {},
): Promise<Record<string, unknown> | null> {
  const data = await proxyJson(path, options);
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  if (record.status === "not_found") return null;
  return record;
}
