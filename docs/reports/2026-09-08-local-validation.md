# Local implementation and validation — 8 September 2026

Checkout: `D:\Documents\ChatGPT\Poro3D-2026-09-08`, cloned from main at `4448c6329fb1dad68d2e3dbcb23bee186dcd838c`. The older checkout was preserved. Changes in this checkout have not been published.

## Frontend

- The selected reservoir now has a lazy 3D preview using the hero's solid geometry builder and faceted material. All nine open-data heightmaps retain their actual active footprint, elevation and thickness; parametric models and custom blocks remain explicitly labelled.
- Rotation, pause/resume, keyboard rotation, reset and true-scale controls are present. Rendering pauses out of view or in a hidden tab, and automatic rotation respects reduced motion. The structural SVG is retained if the renderer cannot initialize or loses its context.
- A first-scroll guide explains the physical idea, pressure/displacement/stress and the workflow, then continues into `/solver`. It highlights real controls, supports Next/Back/Skip/Replay and keyboard navigation, handles unavailable storage, and never submits or changes a simulation.
- Existing scientific style, typography, results stage and solver provenance are retained.

Verification:

| Check | Observed result |
| --- | --- |
| Reservoir geometry and new 3D data/fit tests | 14 passed |
| Reservoir selection tests | 3 passed |
| Canvas fallback regression | 1 passed |
| Tour component and lifecycle tests | 13 passed |
| Next production build | Exit 0; 39 routes generated; existing lint warnings remain |
| Design debt report | Exit 0; no forbidden hex colors; three Canvas source mounts including hero, persistent results stage and selected preview |
| Browser | Volve WebGL scene rendered; selection, pause, rotation controls, replay and home-to-solver navigation exercised. Callout fits a 390×844 viewport; temporary viewport override reset. |

One initial selection test exceeded the default 5-second timeout on this host; a subsequent focused run with a 15-second timeout passed all three assertions. An intermediate dev reload hit a chunk-load error; the generated JS passed a syntax check and reload restored the application. The production build completed separately in `.next-verify`.

Test logs: `D:\Temp\poro-preview-tests.log`, `poro-preview-ui-recheck.log`, `poro-scene-regression.log`, `poro-tour-final.log`, `poro-sep08-build.log`, `poro-sep08-debt.log`.

## Backend

- Public simulation creation maps the documented material, dimensions, time, scalar boundary conditions and mesh divisions into the stored domain configuration. Unsupported boundary condition names/vectors fail validation instead of causing an internal mapping exception.
- The FEniCSx adapter consumes explicit per-axis mesh divisions; older records retain the refinement fallback. The existing physical loading contract remains unchanged.
- Redis configuration precedence is explicit argument, then `REDIS_URL`, then structured settings. Nested settings use factories rather than freezing environment values when the module is imported. Authentication defaults remain enabled.
- Each FEM task reuses one Redis client and closes it in `finally`. Intermediate status updates have a 250 ms rate limit, 1% progress threshold and a one-second heartbeat on available callbacks for slow runs. Stop checks are limited between solver callbacks; this is not a guarantee that a long individual FEM step stops within 250 ms.
- Results are written before the `completed` status. Numerical equations, time steps and output frames are unchanged.
- Worker numerical thread limits and Celery concurrency are configurable, with conservative defaults of one. The shell entrypoint is forced to LF in Git for Windows checkouts.

Integrated focused test command (from `backend`, with project dependencies available):

```powershell
python -m pytest tests/unit/api/test_simulation_payload_mapping.py tests/unit/shared/test_cache_configuration.py tests/unit/simulation/test_solver_progress_reporting.py tests/unit/simulation/test_fenicsx_config_mapping.py -q
```

Observed: **17 passed in 5.19 seconds**, exit 0. Log: `D:\Temp\poro-backend-final.log`.

The synthetic 1,000-callback/one-second test emits five status writes (initial, three intermediate, terminal). This is an event-count test, not an end-to-end FEM speed measurement. The production task test independently asserts one Redis client and result-before-completion ordering.

Environment note: the host's pip configuration redirects installs to `D:\Python\site-packages` even inside a virtual environment. Tests used that dependency directory on `PYTHONPATH` and the isolated Python executable under `D:\Temp\Poro3D-worker-tests`. The missing email validator was installed with an explicit D: target. No global pip configuration was changed.

## Outstanding runtime validation

The previous Docker stack belongs to `/mnt/d/Projetos/Poroelasticidade-3D`, not this clone. No containers/jobs were running at inspection. Starting the existing WSL Docker service did not yield a stable daemon: the service returned to inactive/dead and the socket disappeared. A later read-only WSL diagnostic also stalled; only its command wrapper was stopped. No smoke containers, volumes or production jobs were created or deleted.

Consequently, the new code has **not** completed an API → queue → real FEniCSx solve → result smoke test, and no actual simulation speedup or runtime RAM minimum is claimed. Once WSL/Docker is responsive, validate with current-source containers, a small supported confined-block case, terminal polling and numerical/result checks before deploying.

## Hosting

No public deployment was made. The no-card/no-academic-access assessment and official sources are in [the hosting report](2026-09-08-free-backend-hosting.md). A continuously available free full FEM stack has not been verified.
