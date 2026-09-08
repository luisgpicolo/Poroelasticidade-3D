"use client";

import Link from "next/link";
import { useRef } from "react";
import { ArrowRight, Box, Braces, ChartNoAxesCombined, GitBranch, Play, ScanSearch } from "lucide-react";
import { ReservoirHero } from "@/components/hero/reservoir-hero";
import { AuthorFooter } from "@/components/layout/author-footer";
import { Mark } from "@/components/ui/mark";
import { MicroLabel } from "@/components/ui/hud";
import { GuidedTour, GuidedTourReplay } from "@/components/onboarding/guided-tour";
import { useStageIntent } from "@/hooks/use-stage-intent";

const WORKFLOW = [
  { step: "01", icon: Box, title: "Build the reservoir", copy: "Select a documented reservoir grid or define a new case.", detail: "Geometry · rock stiffness · permeability · porosity · pore fluid", href: "/solver", action: "Set up a case" },
  { step: "02", icon: Braces, title: "Define what happens to it", copy: "Specify how the reservoir is held, drained, loaded, and observed through time.", detail: "Boundary conditions · load · duration · requested time steps", href: "/solver", action: "Configure conditions" },
  { step: "03", icon: Play, title: "Choose the calculation route", copy: "Run the available model with the current case definition.", detail: "FEniCSx coupled 3D FEM · or explicit Terzaghi 1D browser model", href: "/solver", action: "Run the model" },
  { step: "04", icon: ScanSearch, title: "Read the coupled response", copy: "Inspect where fluid pressure, deformation, and stress develop over time.", detail: "Pressure p · displacement u · von Mises stress σ · result frames", href: "/simulations", action: "Inspect results" },
];

const ADVANCED = [
  { title: "Analytics", href: "/analytics", copy: "Compare available runs and their measured outputs." },
  { title: "Time series", href: "/timeseries", copy: "Trace probe behavior and fitted response over time." },
  { title: "Sensitivity", href: "/sensitivity", copy: "Identify inputs with the strongest influence on a response." },
  { title: "Optimization", href: "/optimization", copy: "Compare trials against displacement and consolidation objectives." },
  { title: "Experiments", href: "/experiments", copy: "Keep model-training attempts and their metrics together." },
  { title: "Surrogate models", href: "/surrogate", copy: "Review trained-model accuracy and predictions with recorded metrics." },
];

export default function GuidePage() {
  useStageIntent({ specimen: "none", hud: "none", surface: "transparent", overture: "opening" });
  const scrollRef = useRef<HTMLDivElement>(null);

  return (
    <main ref={scrollRef} data-tour-scroll-root="home" className="pointer-events-auto h-full overflow-y-auto bg-base text-primary">
      <section className="hero-introduction relative w-full" aria-label="Poro3D field introduction">
        <ReservoirHero scrollRef={scrollRef} />
      </section>

      <div className="relative z-10 mx-auto mt-8 w-full max-w-[1180px] px-5 pb-16 sm:px-8">
        <section data-tour="home-introduction" className="border border-default bg-surface px-6 py-9 shadow-[var(--shadow-lg)] sm:px-10 sm:py-12">
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(260px,0.65fr)] lg:items-end">
            <div>
              <div className="flex items-center gap-3"><Mark size={40} /><MicroLabel>PORO3D / COUPLED-FIELD WORKBENCH</MicroLabel></div>
              <h2 className="mt-6 max-w-[17ch] text-[length:clamp(2.6rem,5.4vw,5rem)] font-semibold leading-[0.92] tracking-[-0.06em] text-primary">See pressure reshape a reservoir.</h2>
              <p className="mt-6 max-w-[64ch] text-[length:var(--text-md)] leading-relaxed text-secondary">Poro3D is a scientific workspace for poroelasticity: the interaction between a porous rock and the fluid inside it. When pore pressure changes, the rock can deform; when the rock deforms, the volume available to the fluid changes too. The platform keeps both sides of that response in view—geometry, conditions, time, and the resulting fields.</p>
            </div>
            <aside className="border-l border-[color:var(--accent-primary)] pl-5" aria-label="Project attribution">
              <MicroLabel className="text-accent">AUTHORED BY</MicroLabel>
              <p className="mt-2 text-[length:var(--text-lg)] font-medium text-primary">Luís Gustavo Picolo</p>
              <p className="mt-2 max-w-[34ch] font-mono text-[length:var(--text-xs)] leading-relaxed text-tertiary">Ongoing MBA studies in Software Engineering and Data Science &amp; Analytics · USP/ESALQ</p>
              <GuidedTourReplay className="mt-5" />
            </aside>
          </div>
        </section>

        <section data-tour="home-coupling" data-liquid="surface" className="grid border-x border-b border-subtle bg-elevated md:grid-cols-[0.78fr_1.22fr]" aria-labelledby="coupling-title">
          <div className="border-b border-subtle px-6 py-9 md:border-b-0 md:border-r md:px-10">
            <MicroLabel>THE COUPLING</MicroLabel>
            <h2 id="coupling-title" className="mt-3 max-w-[16ch] text-[length:var(--text-2xl)] font-semibold leading-tight tracking-tight text-primary">One physical loop. Three fields to read.</h2>
            <p className="mt-4 max-w-[46ch] text-[length:var(--text-sm)] leading-relaxed text-secondary">Pore pressure carries fluid loading into the rock. The rock responds through displacement and stress; that deformation changes pore volume, which affects drainage and pressure through time. The arrows describe the coupled model, not separate dashboards.</p>
          </div>
          <div className="relative overflow-hidden px-6 py-9 md:px-10">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-5">
              <div className="border border-subtle bg-surface px-4 py-4"><MicroLabel className="text-accent">FLUID FIELD</MicroLabel><p className="mt-2 font-mono text-[length:var(--text-xl)] font-semibold text-primary">p</p><p className="mt-1 text-[length:var(--text-xs)] text-secondary">Pore pressure drives effective stress.</p></div>
              <div className="flex flex-col items-center gap-2 font-mono text-[length:var(--text-xs)] text-accent" aria-hidden="true"><span>→</span><span>←</span></div>
              <div className="border border-subtle bg-surface px-4 py-4"><MicroLabel className="text-[color:var(--accent-warm)]">ROCK FIELD</MicroLabel><p className="mt-2 font-mono text-[length:var(--text-xl)] font-semibold text-primary">u · σ</p><p className="mt-1 text-[length:var(--text-xs)] text-secondary">Displacement and stress change pore volume.</p></div>
            </div>
            <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-5">
              <div className="border-t border-dashed border-[color:var(--accent-primary)] pt-3 font-mono text-[length:var(--text-xs)] text-tertiary">drainage · permeability · time</div>
              <span className="font-mono text-[length:var(--text-xs)] text-accent" aria-hidden="true">↔</span>
              <div className="border-t border-dashed border-[color:var(--accent-warm)] pt-3 font-mono text-[length:var(--text-xs)] text-tertiary">volume change · stiffness · load</div>
            </div>
          </div>
        </section>

        <section data-tour="home-workflow" className="border-x border-b border-subtle bg-elevated px-6 py-9 sm:px-10" aria-labelledby="workflow-title">
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div><MicroLabel>FROM RESERVOIR TO DECISION</MicroLabel><h2 id="workflow-title" className="mt-2 text-[length:var(--text-2xl)] font-semibold tracking-tight text-primary">A complete simulation workflow, made legible.</h2></div>
            <Link href="/solver" data-tour="home-start-simulation" data-liquid="" className="inline-flex min-h-[44px] items-center gap-2 bg-accent px-5 text-[length:var(--text-md)] font-medium text-[color:var(--bg-base)] no-underline transition-colors hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent-hover)]">Start a simulation <ArrowRight size={16} aria-hidden="true" /></Link>
          </div>

          <ol className="mt-8 grid gap-px border border-subtle bg-subtle md:grid-cols-2 xl:grid-cols-4">
            {WORKFLOW.map((item) => {
              const Icon = item.icon;
              return <li key={item.step} className="group min-h-[292px] bg-elevated px-5 py-6"><div className="flex items-center justify-between"><span className="font-mono text-[length:var(--text-xs)] tabular-nums text-accent">{item.step}</span><Icon size={19} className="text-tertiary transition-transform duration-200 group-hover:translate-x-1 group-hover:text-accent" aria-hidden="true" /></div><h3 className="mt-9 text-[length:var(--text-lg)] font-semibold text-primary">{item.title}</h3><p className="mt-3 text-[length:var(--text-sm)] leading-relaxed text-secondary">{item.copy}</p><p className="mt-4 border-l border-subtle pl-3 font-mono text-[length:var(--text-2xs)] leading-relaxed text-tertiary">{item.detail}</p><Link href={item.href} className="mt-6 inline-flex min-h-[32px] items-center gap-1 text-[length:var(--text-sm)] font-medium text-accent no-underline hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">{item.action} <ArrowRight size={14} aria-hidden="true" /></Link></li>;
            })}
          </ol>
        </section>

        <section className="grid border-x border-b border-subtle bg-surface lg:grid-cols-[0.9fr_1.1fr]" aria-labelledby="solver-path-title">
          <div className="border-b border-subtle px-6 py-9 lg:border-b-0 lg:border-r lg:px-10">
            <MicroLabel>SOLVER PATHS</MicroLabel>
            <h2 id="solver-path-title" className="mt-3 max-w-[19ch] text-[length:var(--text-2xl)] font-semibold leading-tight tracking-tight text-primary">The interface tells you which model produced the result.</h2>
            <p className="mt-4 max-w-[48ch] text-[length:var(--text-sm)] leading-relaxed text-secondary">The 3D FEM solver and analytical column model answer different questions. Poro3D keeps that distinction visible so a convenient result is never presented as a full 3D solve.</p>
          </div>
          <div className="grid gap-px bg-subtle sm:grid-cols-2">
            <article className="bg-surface px-6 py-9"><MicroLabel className="text-accent">WHEN AVAILABLE</MicroLabel><h3 className="mt-3 text-[length:var(--text-xl)] font-semibold text-primary">FEniCSx · coupled 3D FEM</h3><p className="mt-3 text-[length:var(--text-sm)] leading-relaxed text-secondary">The solver service resolves a confined Biot block using quadratic displacement and linear pressure (Tet10 or Hex27). Structural reservoir FEM meshing and other boundary conditions are not yet supported.</p></article>
            <article className="bg-elevated px-6 py-9"><MicroLabel className="text-[color:var(--accent-warm)]">ANALYTICAL MODE</MicroLabel><h3 className="mt-3 text-[length:var(--text-xl)] font-semibold text-primary">Terzaghi · analytical 1D</h3><p className="mt-3 text-[length:var(--text-sm)] leading-relaxed text-secondary">Select Analytical to evaluate independent confined-consolidation columns in the browser. Its route remains labelled in the telemetry.</p></article>
          </div>
        </section>

        <section className="grid border-x border-b border-subtle bg-surface md:grid-cols-[0.72fr_1.28fr]" aria-labelledby="reading-title">
          <div className="border-b border-subtle px-6 py-9 md:border-b-0 md:border-r md:px-10"><ChartNoAxesCombined size={20} className="text-accent" aria-hidden="true" /><h2 id="reading-title" className="mt-4 text-[length:var(--text-xl)] font-semibold text-primary">What the opening field shows</h2><p className="mt-3 text-[length:var(--text-sm)] leading-relaxed text-secondary">The opening is a real reservoir grid. Turbo color encodes top structural elevation, while readouts and source attribution update as you move through the available fields.</p><div className="mt-5 border-l border-[color:var(--accent-warm)] pl-3 font-mono text-[length:var(--text-2xs)] leading-relaxed text-tertiary"><span className="text-[color:var(--accent-warm)]">DISPLAY ONLY</span> · Vertical relief may be exaggerated to make structure readable. Denser triangles improve the display surface; they do not add data samples. Raw readouts remain unchanged.</div></div>
          <div className="px-6 py-9 md:px-10"><MicroLabel>ANALYSE BEYOND ONE RUN</MicroLabel><div className="mt-4 grid gap-3 sm:grid-cols-3">{ADVANCED.map((tool) => <Link key={tool.href} href={tool.href} data-liquid="" className="group min-h-[145px] border border-subtle px-4 py-4 no-underline transition-colors hover:border-default focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"><GitBranch size={15} className="text-tertiary group-hover:text-accent" aria-hidden="true" /><h3 className="mt-5 text-[length:var(--text-sm)] font-semibold text-primary">{tool.title}</h3><p className="mt-2 text-[length:var(--text-xs)] leading-relaxed text-tertiary">{tool.copy}</p></Link>)}</div></div>
        </section>
        <AuthorFooter />
      </div>
      <GuidedTour mode="home" />
    </main>
  );
}
