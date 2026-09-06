# Complete analytical animation

Analytical results expose every completed time step, including the initial
condition. A 50-step run has 51 frames, independent of the display element or
reservoir mesh density. Cancellation retains only completed times.

`analytical_frames.version = 1` is a lossless representation of the nodal
fields: confined-consolidation constants, applied load, local column heights
and normalized nodal elevations. The mesh carries the full `time_steps` array.
Each requested field frame is evaluated by `confinedPoint` at that exact time.
There is no temporal interpolation or new physical model.

`hydrateAnalyticalFrames` restores indexed `fields[name][step]` access after
JSON transport. It caches two evaluated frames; eviction discards only derived
arrays, never times or the data required to evaluate them again. These lazy
arrays serialize as `[]`; API/cache consumers must hydrate the accompanying
`analytical_frames` descriptor before reading nodal fields. Dense FEM payloads
have no descriptor and retain their existing array format. Browser cache
schema 5 invalidates older sampled analytical meshes when a saved recipe can
regenerate them. Unrecoverable historical FEM data is never interpolated.

For the constant-load confined-column solution, pressure decreases and
displacement and von Mises increase at each node. Fixed color ranges therefore
use extrema from the first and last completed instants. FEM ranges inspect
all supplied frames because FEM histories need not be monotone.

The Three.js mesh acknowledges a frame in `onAfterRender`, after its scalar
colors have been applied. Playback schedules one transition after that
acknowledgement, at 500 ms / speed. Render delays and background tabs delay the
sequence instead of accumulating catch-up transitions. Manual scrubbing still
allows direct access to any completed step.
