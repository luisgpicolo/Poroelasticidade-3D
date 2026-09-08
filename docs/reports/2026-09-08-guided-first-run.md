# Larger reservoir preview and first-run guide

The selection preview now has a 360/440/480 px responsive canvas. Its camera fits the emitted reservoir geometry over the permitted orbit, rather than fitting an empty bounding sphere. The fit uses a 4% margin, is memoized, and preserves the source outline, topology and physical data. Context-loss listeners are cleaned up when the canvas unmounts.

The guide continues from home into setup. `Use example` explicitly loads a 1 × 1 × 10 m Berea/water block and selects the browser's analytical Terzaghi route. `Run my first simulation` calls the existing solver and persistence pipeline. The tutorial then follows the exact generated simulation ID into the results viewer, explains the field controls, timeline and provenance, and offers `Finish and return home`.

This is a Terzaghi 1D learning calculation displayed in a 3D viewer. It does not claim to be a coupled 3D FEM calculation. Normal simulation runs retain their selected runtime.

## Verification

- Six focused frontend test files: 42 passed. These include all nine OpenData maps, independent Three.js camera projections, real analytical computation and result recovery, progress/error/retry/stop/skip behavior, and result-ID isolation.
- After the cross-route handoff fix: all nine guided-tour tests passed, including home unmount, StrictMode solver mount, another remount, and explicit example acceptance. The handoff remains pending until acceptance or skip.
- Browser check on the local server: the guided calculation produced 13 frames and 275 vertices, opened its real 3D result, continued through all four result steps, and returned home on completion.
- The corrected home-to-solver continuation was also confirmed in the browser. The enlarged Volve preview was inspected at desktop and narrow viewport sizes.
- Production build completed successfully (39 static pages), with existing repository lint warnings. Final targeted ESLint checks for the guide, preview scene and their helpers passed with zero warnings.
- Cold Next.js development route compilation was slow during browser checks; the computation itself completed in the browser. These observations are not a production performance benchmark.

No backend equations, cloud service settings or reservoir source datasets were changed in this update.
