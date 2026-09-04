# Frontend revision — 2026-09-04

Preview: http://127.0.0.1:3100/

This revision integrates the Cloud main commit `2a3aa431c5d3e90f2f2da218d4050344e64a335e`. The user authorized publishing the completed revision to `main` after preserving the Cloud project.

The complete Cloud checkout and history are saved at `D:\Backups\Poro3D\cloud-20260904-191819-2a3aa431`. Its HEAD matched the remote, the checkout was clean, and `git fsck --full --no-dangling` passed. `BACKUP-MANIFEST.txt` records the source and verification. Publication uses a normal push and preserves the Cloud commits.

## Changes

- The opening shows a lightweight mark while WebGL prepares its first frame. The page wrapper no longer hides server-rendered content, and transparent scene transitions release the depth buffer correctly.
- The header projects and rotates the same 3D solid as the opening. Animation pauses during the concealed opening and respects reduced motion.
- The next-field control is a visible 60 px circular glass button, inset from the right edge.
- The reservoir has a larger camera framing, four times as many visual triangles, and 1.8× vertical relief. These are display changes: raw depth colors, source active cells, solver geometry, and numerical readouts are preserved.
- Actual screen-coordinate cursor movement paints a continuous refractive surface trace and emits waves along mesh adjacency. Stationary pointers, including synthetic raycast updates as the model rotates, cannot start new traces or waves. Existing effects dissipate naturally; reduced motion disables propagation.
- The refraction pass sleeps before the first emission and after its decay horizon. Field changes dispose the material's fallback texture while respecting render-target texture ownership.
- Stable per-facet highlights restore diamond-like sparkle as the reservoir turns. Lighting and refraction preserve the scientific depth colormap.
- Layered Liquid Glass adds directional highlights, edge shading, localized refraction, and pointer lighting, with restrained behavior on touch and reduced-motion devices.
- Interface text, accessible labels, numerical formatting, scientific descriptions, and frontend API messages are in English.
- The introduction credits Luís Gustavo Picolo and his ongoing MBAs in Software Engineering and Data Science & Analytics at USP/ESALQ.
- The expanded guide explains coupled pore pressure and rock deformation, then covers four stages: geometry/materials, boundary conditions and loading, calculation route, and interpretation. It distinguishes the FEniCSx 3D solver from the browser's analytical 1D fallback and links to the advanced analysis tools. Its content begins below the hero without covering the field readouts.

## Validation

- Production build: passed; 39 static pages generated.
- TypeScript and ESLint: passed without errors; existing lint warnings remain.
- Integrated regression suite: 519 tests passed across 47 files. The subsequent material disposal fix passed a new lifecycle regression; the targeted lifecycle, frost, and cursor-motion run passed all 27 tests.
- Two additional frost lifecycle regressions passed: no work before emission, exactly 640 idle decay steps before clearing/sleeping, and a fresh horizon when movement resumes.
- Geometry and framing checks include all five fields, denser meshes, 1.8× relief, and portrait/desktop camera bounds.
- Browser checks cover the opening transition, mesh/refraction, rotation highlights, field switching, shared header mark, expanded guide, and English controls. The refinement was inspected at actual 590 × 912 and 1280 × 720 viewports; camera bounds were also tested mathematically at narrower portrait and wider desktop dimensions.

The detached components of Volve are part of its source active-cell mask and remain intact. Scientific geometry and solver equations were preserved.

## Start the local preview again

The preview is already running. If it has been stopped, run in PowerShell:

```powershell
Set-Location 'D:\Documents\ChatGPT\Poro3D\frontend'
$env:TEMP = 'D:\Temp'
$env:TMP = 'D:\Temp'
$env:npm_config_cache = 'D:\npm-cache'
npm run dev -- --hostname 127.0.0.1 --port 3100
```

Design decisions are recorded in `frontend/DESIGN-LOG.md`.
