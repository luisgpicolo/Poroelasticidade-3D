# Info report implementation plan

**Goal:** Add an English Info destination to the left navigation with a complete, interactive explanation of Poro3D grounded in the current source.

**Architecture:** A bounded report route uses the existing stage/surface contract. Typed report data is separate from presentation. No solver behavior, dependencies, or deployment topology changes.

**Design:** Retain the scientific Data-Driven Dashboard, Space Grotesk / JetBrains Mono, AMOLED / teal / amber. Use a reading map, selectable computation paths, architecture details and expandable equation explanations. Follow `frontend/DESIGN.md`; the user's request authorizes this addition and prior publication authorization remains applicable.

## Work and ownership

- [x] Root: `src/lib/project-info.ts` evidence-backed chapters, formulas, glossary, services, references; inspect actual code and verify primary citations.
- [x] Designer: `src/app/info/` and `src/components/info/`; responsive report, keyboard navigation, search, compute explorer and actual `data-guide` anchors. Declare `useStageIntent({ specimen: "none", hud: "none", surface: "glass-full" })`.
- [x] Root: integrate `/info` in Spine, command palette, telemetry and workspace guide. Keep route labels English.
- [x] Read-only specialists: validate backend/compose facts and numerical/model provenance; report discrepancies before publishing content.
- [x] Root and reviewer: test navigation, content search and interactive controls; verify report anchors and stage coverage; type-check and production build; inspect the rendered report.
- [x] Root: record design and evidence and prepare reviewed changes for the authorized publication to main.

Publication uses a normal push without force. The remote SHA is checked and reported in the delivery message.

## Acceptance criteria

Info is directly accessible from the left rail with a visible Info label. The report explains the coupled physical problem, hosted analytical versus external FEM execution, actual ports and adapters, Docker service roles, frontend state/rendering, data provenance and storage, ML/sensitivity/optimization, units, assumptions and references. Code presence must not be described as proof that an optional service is currently running. Search and chapter navigation work with keyboard and narrow screens. Reading Info never launches a simulation or changes existing results.
