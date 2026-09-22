import { gunzipSync } from 'node:zlib';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/v1/solver/analytical/route';

/** In-process HTTP bridge: runs the real server handler and emulates browser gzip decoding. */
export async function hostedFetch(url: unknown, init?: RequestInit): Promise<Response> {
  if (String(url) !== '/api/v1/solver/analytical') throw new TypeError('Failed to fetch');
  // jsdom's AbortSignal belongs to a different realm from Node's Request.
  // The production browser transports cancellation over HTTP, not as this object.
  const { signal: _signal, ...requestInit } = init ?? {};
  const response = await POST(new NextRequest('http://localhost/api/v1/solver/analytical', requestInit));
  if (response.headers.get('content-encoding') !== 'gzip') return response;
  return new Response(gunzipSync(Buffer.from(await response.arrayBuffer())).toString(), {
    status: response.status, headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Same bridge, but tolerant of the other routes a test may touch.
 *
 * Mesh regeneration (`mesh-store.replayResult`) goes through
 * `hosted-analytical-client`, i.e. `fetch('/api/v1/solver/analytical')`: under
 * jsdom there is no server, so a blanket `Response('{}')` stub makes every
 * replay fail with "The server did not return a complete result for this run".
 * Tests that also exercise the mesh-mirroring POST to
 * `/api/v1/simulations/{id}/mesh` still need those calls to answer, and to stay
 * observable through `expect(fetchMock).toHaveBeenCalledWith(...)`, so anything
 * that is not the analytical route gets an empty 200 instead of a TypeError.
 */
export async function hostedOrEmptyFetch(url: unknown, init?: RequestInit): Promise<Response> {
  if (String(url) !== '/api/v1/solver/analytical') {
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return hostedFetch(url, init);
}
