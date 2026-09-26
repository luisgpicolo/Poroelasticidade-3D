import { describe, expect, it } from 'vitest';
import { hostedFetch } from '../hosted-fetch';
import { hydrateAnalyticalFrames } from '@/lib/analytical-frames';

const config = {
  geometry: { length: 10, width: 10, height: 10 },
  material: { young_modulus: 14.4e9, poisson_ratio: 0.2, permeability: 1.9e-13, biot_coefficient: 0.79, porosity: 0.21, fluid_viscosity: 0.001 },
  solver: { time_steps: 12, total_time: 100 }, load_magnitude: 1e6, element_type: 'tet4',
};
const request = (body: unknown) => hostedFetch('/api/v1/solver/analytical', {
  method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
});
describe('hosted solver endpoint', () => {
  it('computes the run and returns every frame in lossless form with the submitted identity', async () => {
    const response = await request({ config, simulation_id: 'server-test' });
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.simulation_id).toBe('server-test');
    expect(result.status).toBe('completed');
    // Every requested time is displayable: the lossless representation travels
    // and each frame is evaluated from it on demand.
    expect(result.mesh.analytical_frames).toBeDefined();
    expect(result.mesh.time_steps).toHaveLength(13);
    hydrateAnalyticalFrames(result.mesh);
    expect(result.mesh.fields.pressure).toHaveLength(13);
    expect(result.mesh.fields.pressure[12].length).toBe(result.mesh.vertices.length / 3);
    expect(result.probes.probe_lines[0].timesteps).toHaveLength(13);
  });
  it.each([0, 501, 2.5, '50'])('rejects invalid time steps %s before calculation', async (steps) => {
    const response = await request({ config: { ...config, solver: { ...config.solver, time_steps: steps } }, simulation_id: 'invalid-test' });
    expect(response.status).toBe(422);
    expect((await response.json()).detail).toContain('solver.time_steps');
  });
  it('rejects incomplete and malformed input', async () => {
    expect((await request({ config: {}, simulation_id: 'invalid-test' })).status).toBe(422);
    expect((await hostedFetch('/api/v1/solver/analytical', { method: 'POST', body: '{broken' })).status).toBe(400);
  });
});
