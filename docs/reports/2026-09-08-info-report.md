# Interactive Info report

The `/info` workspace adds a labelled destination to the left rail, the command palette and the telemetry trail. Its 12 English chapters explain the project purpose, simulation workflow, Biot equations, analytical consolidation, FEM, hexagonal architecture, frontend, Docker services, reservoir provenance, ML/sensitivity, reliability and references. A glossary supplies symbol definitions and units.

The report uses source-reviewed typed content in `frontend/src/lib/project-info.ts`. Presentation remains in `frontend/src/components/info/info-report.tsx`, with the existing full glass surface and an empty stage. No dependency, numerical algorithm, service configuration or backend behavior is changed.

## Interaction

- Chapter navigation accounts for the sticky toolbar and the actual scrolling surface.
- Search filters chapters and returns the reader to the results without moving focus out of the input.
- The compute explorer switches its explanation between hosted analytical and external FEM; it does not change the application's compute mode or launch a run.
- Architecture and service details appear in their corresponding chapters. Equations expand with explanations, units and implementation pointers.
- The five-step Info guide covers the overview, navigation, compute paths, equations and source library; it is replayable from the global help button.

## Content review findings

- New hosted analytical calculations execute on the application server, not in a browser-only fallback.
- The direct external `/solver/run` dispatch uses a box domain and drops structural metadata before reaching the worker. The report explicitly records this existing limitation; it does not falsely claim that heightmaps are rejected or solved as irregular FEM domains.
- The direct Celery task transports fluid properties, while the service-layer FEniCSx adapter assumes water-like viscosity. These paths are explained separately.
- The direct task stores temporary Redis results. Repository-backed SimulationService persistence through PostgreSQL and MinIO is a different path.
- The core compose override retains ngrok along with the six primary services. Optional infrastructure declarations are not presented as evidence of live availability.
- Sobol estimates use the analytical scalar model; the primary indices average the three response-specific indices. Frozen ML artifacts are distinguished from current training or independent validation.

## Verification record

The final focused navigation, Info, guide and stage-coverage suite passed all 20 tests. The final production build, including type and lint checks, completed with exit code 0 and generated the Info route. Browser checks confirmed the five-step guide, compute-path toggle, equation disclosure, chapter search and focus retention. At 1280 px the search status appeared below the sticky toolbar (167 px versus its 148 px lower edge); at 390 px there was no page-level horizontal overflow and the status remained below the toolbar. Independent review found no remaining material correctness or UX blocker. Local verification logs are `D:/Temp/poro-info-tests-final.log` and `D:/Temp/poro-info-build-final.log`.

Scientific references include the [Itasca confined-consolidation benchmark](https://docs.itascacg.com/itasca900/flac3d/zone/test3d/Fluid/1DConsolidation/1dconsolidation.html) and [DOLFINx documentation](https://docs.fenicsproject.org/dolfinx/v0.9.0/python/). Architectural and operational reference links include [Cockburn's ports and adapters](https://alistair.cockburn.us/hexagonal-architecture) and [Docker Compose](https://docs.docker.com/compose/). The UI source library links to original theory and dataset pages, including Equinor, SINTEF, SODIR, UNICAMP and the Groningen Zenodo record.
