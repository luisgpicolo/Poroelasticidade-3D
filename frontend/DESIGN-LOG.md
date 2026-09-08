# Design log

## 2026-09-04 — Poro3D home and control-room chrome

- Style: Data-Driven / Dashboard Aesthetic, adapted to the existing control-room system.
- Type: Space Grotesk and JetBrains Mono.
- Palette: AMOLED black, teal primary, amber physical-load accent.
- Hero: full-bleed real reservoir field; the guide begins below the hero without covering source attribution or data readouts.
- Techniques: SVG projection of the same 3D solid used by the opening scene, liquid-glass circular next-field control, cursor-following triangular facets and a local outward wave, and a three-step first-run guide.
- Motion: the header solid rotates at a capped rate and pauses while hidden; reduced motion disables rotation and the traveling wave. The hero owns the entrance animation, and the route wrapper remains visible during hydration.
- Content: English interface and scientific descriptions; Luís Gustavo Picolo's ongoing MBA studies at USP/ESALQ are credited in the opening, hero, and introduction.
- Geometry: preserve all source active cells, including Volve's disconnected components. Turbo continues to encode top depth; cursor highlights add no accent-color tint.

## 2026-09-04 — Surface refinement and cloud integration

- Style retained: Data-Driven / Dashboard Aesthetic; Space Grotesk + JetBrains Mono; black, teal and amber.
- Reservoir: 2 subdivisions per edge (4x triangles), 1.8x explicitly labelled visual vertical scale; source values, masks, footprints and readouts preserved.
- Framing: portrait field width increased 20–30%; all five fields fit inside tested viewport bounds over 144 yaw samples.
- Interaction: integrate the cloud frost/refraction buffer and mesh-connectivity wavefronts. Actual screen displacement gates both paint and wave emission; replayed stationary raycasts do not emit. Refined triangles retain the same physical wave reach.
- Diamonds: stable per-triangle seeds and angle-dependent achromatic specular light, with richer clearcoat. No time-driven glitter oscillator.
- Glass: directional specular edges, localized highlights and deeper translucent surfaces; touch/reduced-motion fallbacks.
- Guide: coupled pressure–deformation diagram, full configuration-to-results workflow, solver provenance comparison, and links to all advanced workbenches.
- Cloud version preserved before integration: 2a3aa431c5d3e90f2f2da218d4050344e64a335e, full clone D:\Backups\Poro3D\cloud-20260904-191819-2a3aa431.

## 2026-09-08 — First-visit guided tour

- Style retained: Data-Driven / Dashboard Aesthetic, Space Grotesk + JetBrains Mono, AMOLED black with teal instrument focus and amber physical-load cues.
- Entry: the tutorial is dormant through the opening hero. It begins automatically only when a first-time visitor scrolls past the hero and the explanatory introduction becomes visible.
- Interaction: a real-DOM spotlight and directional callout follow the live page or solver controls. The callout has Back, Next, Skip, Escape, focusable dialog semantics, responsive positioning, and a visible Replay guide action on both routes.
- Scope: the home sequence explains coupled rock/fluid response and the end-to-end workflow. Continuing opens `/solver`; the solver sequence covers documented reservoir context, 3D preview, materials, boundary conditions, deliberate run control, and result provenance. It never changes inputs or triggers a calculation.
- Persistence: completion and skip are stored defensively in local storage; the one-time home-to-solver continuation uses guarded session storage. Missing DOM targets advance or close harmlessly instead of trapping the page.
