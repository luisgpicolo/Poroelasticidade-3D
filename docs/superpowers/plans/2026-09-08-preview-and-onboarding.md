# Reservoir preview and first-visit guide

**Goal:** Give new visitors a rotating 3D reservoir preview and an optional, contextual walkthrough of the platform and simulation controls.

**Architecture:** Keep the scientific control-room design. The selected-reservoir preview reuses the hero's solid mesh builder and physical material, with one lazy-loaded, bounded preview scene, explicit rotation controls, reduced motion, and a structural SVG fallback. The guided tour uses actual DOM targets, a spotlight and arrow, guarded local persistence, and explicit navigation from the introduction to the solver. It never changes parameters or starts a calculation.

**Constraints:** English interface; AMOLED/teal/amber; Space Grotesk and JetBrains Mono; preserve current solver limitations, source attribution, numerical data, existing result-stage canvas, and the existing hero. Work in `D:\Documents\ChatGPT\Poro3D-2026-09-08`; temporary files and caches stay on D:. No new dependencies.

- [ ] Test and implement preview model adaptation, fit for rotation, and preserved real geometry.
- [ ] Implement lazy 3D lighting, manual/automatic rotation, reset/true scale, idle pause, and fallback.
- [ ] Implement first-scroll onboarding, explanatory steps and pointers, skip/back/next/replay, keyboard access, and solver continuation.
- [ ] Run affected regression tests, production build, and browser checks at desktop/mobile sizes.
- [ ] Record design decisions and delivery evidence.
