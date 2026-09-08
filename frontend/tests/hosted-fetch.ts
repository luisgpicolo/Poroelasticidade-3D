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
