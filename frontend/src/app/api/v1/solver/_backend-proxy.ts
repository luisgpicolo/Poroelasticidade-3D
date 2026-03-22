/**
 * Helper to proxy requests to the FastAPI backend when BACKEND_URL is set.
 * Returns null if no backend is configured.
 */

export function getBackendUrl(): string | null {
  return process.env.BACKEND_URL || null;
}

/**
 * Proxy a request to the FastAPI backend.
 * Returns the Response from the backend, or null if no backend is configured.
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
        ...headers,
      },
      body,
    });

    return resp;
  } catch (error) {
    // Backend is unreachable — return null so caller can fall back
    console.error(`Backend proxy error (${url}):`, error);
    return null;
  }
}
