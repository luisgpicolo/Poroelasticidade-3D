import { gzipSync } from 'node:zlib';
import { NextRequest, NextResponse } from 'next/server';
import { computeTerzaghiAnalytical, type TerzaghiConfig } from '@/lib/terzaghi-solver';
import { materializeHostedResult } from '@/lib/hosted-analytical-server';
import { validateAnalyticalConfig } from '@/lib/simulation-validation';

export const runtime = 'nodejs';
export const maxDuration = 60;
const BODY_LIMIT = 4_000_000;

/** One bounded request owns its calculation and returns the result. No warm-instance job store. */
export async function POST(request: NextRequest) {
  try {
    if (Number(request.headers.get('content-length')) > BODY_LIMIT)
      return NextResponse.json({ detail: 'The reservoir input is too large (maximum 4 MB).' }, { status: 413 });
    const raw = await request.text();
    if (Buffer.byteLength(raw) > BODY_LIMIT)
      return NextResponse.json({ detail: 'The reservoir input is too large (maximum 4 MB).' }, { status: 413 });
    let body;
    try { body = JSON.parse(raw); } catch {
      return NextResponse.json({ detail: 'Send a valid JSON simulation configuration.' }, { status: 400 });
    }
    const errors = validateAnalyticalConfig(body?.config);
    if (errors.length) return NextResponse.json({ detail: errors.map(error => error.message).join(' '), errors }, { status: 422 });
    const id = body?.simulation_id;
    if (typeof id !== 'string' || !/^[\w-]{1,120}$/.test(id))
      return NextResponse.json({ detail: 'A valid simulation identifier is required.' }, { status: 422 });
    const started = Date.now();
    const result = await computeTerzaghiAnalytical(body.config as TerzaghiConfig, {
      simId: id, shouldStop: () => request.signal.aborted || Date.now() - started > 45_000,
    });
    if (result.status !== 'completed') return NextResponse.json({
      detail: request.signal.aborted ? 'The request was cancelled.' : 'This run exceeded the hosted time budget. Reduce time steps and retry.',
    }, { status: request.signal.aborted ? 499 : 422 });
    const payload = gzipSync(JSON.stringify(materializeHostedResult(result)));
    if (payload.byteLength > BODY_LIMIT) return NextResponse.json({
      detail: 'This result exceeds the hosted transfer budget. Reduce time steps or use a quadratic display mesh (Tet10 or Hex27).',
    }, { status: 422 });
    return new Response(new Uint8Array(payload), { headers: {
      'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store',
    } });
  } catch (error) {
    return NextResponse.json({ detail: error instanceof Error ? error.message : 'The hosted solver could not complete this run.' }, { status: 422 });
  }
}
