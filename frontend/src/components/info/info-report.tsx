"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  BookOpen,
  Braces,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Code2,
  Database,
  ExternalLink,
  FileText,
  Layers3,
  Search,
  ServerCog,
  Sigma,
  Workflow,
} from "lucide-react";
import { MicroLabel } from "@/components/ui/hud";
import {
  INFO_ARCHITECTURE,
  INFO_CHAPTERS,
  INFO_COMPUTE_PATHS,
  INFO_GLOSSARY,
  INFO_META,
  INFO_REFERENCES,
  INFO_SERVICES,
  INFO_WORKSPACES,
} from "@/lib/project-info";

const iconByChapter: Record<string, typeof BookOpen> = {
  overview: BookOpen,
  workflow: Workflow,
  physics: Sigma,
  analytical: Sigma,
  fem: Layers3,
  architecture: Braces,
  frontend: Code2,
  services: ServerCog,
  data: Database,
  ml: Database,
  reliability: CheckCircle2,
  references: FileText,
};

function sectionMatches(
  chapter: (typeof INFO_CHAPTERS)[number],
  term: string,
) {
  if (!term) return true;
  const supplementary = [
    ...(chapter.id === "services" ? INFO_SERVICES.flatMap((service) => [service.name, service.role, service.runtime, service.availability]) : []),
    ...(chapter.id === "architecture" ? INFO_ARCHITECTURE.flatMap((node) => [node.label, node.summary, ...node.details, ...node.files]) : []),
    ...(chapter.id === "references" ? INFO_REFERENCES.flatMap((reference) => [reference.title, reference.authors ?? "", reference.year ?? "", reference.kind]) : []),
  ];
  const corpus = [
    chapter.title,
    chapter.kicker,
    chapter.summary,
    ...chapter.blocks.flatMap((block) => [
      block.title,
      ...block.paragraphs,
      ...(block.bullets ?? []),
      block.formula ?? "",
      block.symbols ?? "",
      block.source ?? "",
    ]),
    ...supplementary,
  ]
    .join(" ")
    .toLowerCase();
  return corpus.includes(term);
}

function scrollWithinSurface(target: HTMLElement, navHeight: number, behavior: ScrollBehavior) {
  const scrollSurface = target.closest(".overflow-y-auto");
  if (!(scrollSurface instanceof HTMLElement)) {
    if (typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior, block: "start" });
    }
    return;
  }
  const surfaceRect = scrollSurface.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  if (typeof scrollSurface.scrollTo === "function") {
    scrollSurface.scrollTo({
      top: Math.max(0, scrollSurface.scrollTop + targetRect.top - surfaceRect.top - navHeight - 12),
      behavior,
    });
  }
}

function ComputePath({ id }: { id: "hosted" | "fem" }) {
  const path = INFO_COMPUTE_PATHS.find((candidate) => candidate.id === id);
  if (!path) return null;
  const teal = id === "hosted";
  return (
    <article className="rounded-lg border border-default bg-elevated p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <MicroLabel>{teal ? "Default path" : "Optional path"}</MicroLabel>
          <h3 className="mt-1 text-[length:var(--text-lg)] font-semibold text-primary">{path.label}</h3>
        </div>
        <span className={teal ? "rounded-full border border-accent-glow bg-accent-subtle px-2 py-1 font-mono text-[10px] text-accent" : "rounded-full border border-strong bg-surface px-2 py-1 font-mono text-[10px] text-secondary"}>
          {teal ? "same-origin" : "configured API"}
        </span>
      </div>
      <p className="mt-3 max-w-2xl text-[length:var(--text-base)] leading-6 text-secondary">{path.summary}</p>
      <ol className="mt-5 grid gap-2 sm:grid-cols-2">
        {path.steps.map((step, index) => (
          <li key={step.title} className="flex gap-3 rounded-md border border-subtle bg-surface p-3">
            <span className={teal ? "flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent-subtle font-mono text-[10px] text-accent" : "flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent-warm-subtle font-mono text-[10px] text-accent-warm"}>{String(index + 1).padStart(2, "0")}</span>
            <span><strong className="block text-[12px] text-primary">{step.title}</strong><span className="mt-1 block text-[11px] leading-5 text-secondary">{step.description}</span></span>
          </li>
        ))}
      </ol>
      {path.limits.length > 0 && <div className="mt-4 border-l-2 border-accent-warm pl-3">
        <MicroLabel>Operational boundary</MicroLabel>
        <ul className="mt-2 space-y-1 text-[11px] leading-5 text-secondary">{path.limits.map((limit) => <li key={limit}>• {limit}</li>)}</ul>
      </div>}
    </article>
  );
}

function ArchitectureExplorer() {
  const flow = [
    ["Inbound adapter", "FastAPI / task entry", "HTTP routers and queued-task entry points translate outside requests."],
    ["Application + domain", "Use cases and simulation model", "Commands, validation, entities and value objects coordinate the problem."],
    ["Ports + adapters", "Solver, repository and storage", "Adapters implement contracts owned by the core: FEniCSx, PostgreSQL and MinIO."],
  ];
  return <section className="mt-6 rounded-lg border border-default bg-elevated p-4 sm:p-5" aria-label="Hexagonal architecture explorer">
    <MicroLabel>Architecture explorer</MicroLabel>
    <h3 className="mt-1 text-[length:var(--text-lg)] font-semibold text-primary">How a service connects.</h3>
    <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto_1fr] sm:items-stretch">
      {flow.map(([kind, label, description], index) => <div key={kind} className="contents"><div className={index === 1 ? "min-w-0 rounded-md border border-accent-glow bg-accent-subtle p-3" : "min-w-0 rounded-md border border-subtle bg-surface p-3"}><MicroLabel>{kind}</MicroLabel><p className="mt-2 text-[11px] font-medium leading-5 text-primary">{label}</p><p className="mt-2 text-[10px] leading-5 text-secondary">{description}</p></div>{index < 2 && <div className="hidden items-center justify-center sm:flex" aria-hidden="true"><ArrowRight size={16} className="text-accent" /></div>}</div>)}
    </div>
    <p className="mt-4 border-l-2 border-accent-warm pl-3 text-[11px] leading-5 text-secondary">The direct worker route and the hosted TypeScript analytical API are documented exceptions: they do not claim to traverse every Python hexagonal layer.</p>
    <div className="mt-5 grid gap-2 sm:grid-cols-2">
      {INFO_ARCHITECTURE.map((node, index) => <details key={node.id} className="group min-w-0 rounded-md border border-subtle bg-surface" open={index === 0}><summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-3"><span><span className="font-mono text-[10px] text-accent">{node.id.toUpperCase()}</span><strong className="ml-2 text-[12px] text-primary">{node.label}</strong></span><ChevronDown size={14} className="shrink-0 text-tertiary transition-transform group-open:rotate-180" /></summary><div className="border-t border-subtle px-3 pb-3 pt-2"><p className="break-words text-[11px] leading-5 text-secondary">{node.summary}</p><ul className="mt-2 space-y-1 font-mono text-[10px] text-tertiary">{node.files.map((file) => <li key={file} className="break-all">↳ {file}</li>)}</ul><ul className="mt-2 space-y-1 text-[11px] leading-5 text-secondary">{node.details.map((detail) => <li key={detail}>• {detail}</li>)}</ul></div></details>)}
    </div>
  </section>;
}

function ServicesLedger() {
  return <section className="mt-6 rounded-lg border border-default bg-elevated p-4 sm:p-5" aria-label="Docker services ledger"><MicroLabel>Services ledger</MicroLabel><h3 className="mt-1 text-[length:var(--text-lg)] font-semibold text-primary">What each container contributes.</h3><dl className="mt-4 grid gap-x-5 divide-y divide-subtle border-y border-subtle lg:grid-cols-2 lg:divide-x">{INFO_SERVICES.map((service) => <div key={service.name} className="min-w-0 py-3 lg:px-3"><dt className="break-words text-[12px] font-medium text-primary">{service.name}</dt><dd className="mt-1 break-words text-[11px] leading-5 text-secondary">{service.role}</dd><dd className="mt-1 break-words font-mono text-[10px] text-tertiary">{service.runtime} · {service.availability}</dd></div>)}</dl></section>;
}

export function InfoReport() {
  const [query, setQuery] = useState("");
  const [activePath, setActivePath] = useState<"hosted" | "fem">("hosted");
  const navigationRef = useRef<HTMLElement>(null);
  const resultsRef = useRef<HTMLElement>(null);
  const term = query.trim().toLowerCase();
  const chapters = useMemo(() => INFO_CHAPTERS.filter((chapter) => sectionMatches(chapter, term)), [term]);

  useEffect(() => {
    if (!term || !resultsRef.current) return;
    scrollWithinSurface(resultsRef.current, navigationRef.current?.getBoundingClientRect().height ?? 0, "auto");
  }, [term]);

  const jumpToChapter = (id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scrollWithinSurface(target, navigationRef.current?.getBoundingClientRect().height ?? 0, reducedMotion ? "auto" : "smooth");
  };

  return (
    <main className="mx-auto w-full max-w-[1180px] pb-12" aria-labelledby="info-title">
      <section data-guide="info-overview" id="dossier-top" className="border-b border-default pb-7">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_260px] lg:items-end">
          <div>
            <div className="flex items-center gap-2"><CircleHelp size={14} className="text-accent" /><MicroLabel>Info · project dossier · versioned implementation notes</MicroLabel></div>
            <h1 id="info-title" className="mt-3 max-w-3xl text-[clamp(30px,4vw,52px)] font-semibold leading-[0.95] tracking-[-0.045em] text-primary">Poro3D, explained from input to result.</h1>
            <p className="mt-4 max-w-3xl text-[length:var(--text-md)] leading-7 text-secondary">A technical reading room for the poroelasticity platform: its physical model, compute paths, interface, services, data limits and sources. Read it linearly or move directly to a question.</p>
          </div>
          <div className="border-l border-accent-glow pl-4">
            <MicroLabel>Academic context</MicroLabel>
            <p className="mt-2 text-[13px] leading-6 text-primary">{INFO_META.author}</p>
            <p className="mt-1 text-[11px] leading-5 text-secondary">{INFO_META.programme}</p>
            <p className="mt-3 font-mono text-[10px] leading-5 text-tertiary">{INFO_META.scope}</p>
          </div>
        </div>
      </section>

      <section ref={navigationRef} data-guide="info-navigation" className="sticky top-0 z-20 -mx-3 border-b border-default bg-base/95 px-3 py-3 backdrop-blur sm:-mx-5 sm:px-5" aria-label="Info navigation">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <nav className="flex max-w-full gap-1 overflow-x-auto pb-1" aria-label="Report chapters">
            {chapters.map((chapter) => (
              <button key={chapter.id} type="button" data-liquid onClick={() => jumpToChapter(chapter.id)} className="shrink-0 rounded-md px-2.5 py-2 text-left font-mono text-[10px] text-secondary hover:bg-hover hover:text-primary">
                <span className="text-tertiary">{String(INFO_CHAPTERS.indexOf(chapter) + 1).padStart(2, "0")}</span> {chapter.title}
              </button>
            ))}
          </nav>
          <div className="flex min-h-10 w-full items-center gap-2 rounded-md border border-default bg-surface px-3 lg:w-[250px]">
            <Search size={14} className="shrink-0 text-tertiary" />
            <label htmlFor="info-search" className="sr-only">Search chapters</label>
            <input id="info-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search chapters" className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-primary outline-none placeholder:text-disabled" />
            {query && <button type="button" onClick={() => setQuery("")} className="text-[10px] text-accent">Clear</button>}
          </div>
        </div>
      </section>

      {!term && <section data-guide="info-explorer" className="py-8" aria-labelledby="compute-title">
        <div className="flex flex-col gap-4 border-b border-default pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div><MicroLabel>01 · Choose the compute path</MicroLabel><h2 id="compute-title" className="mt-1 text-[length:var(--text-2xl)] font-semibold tracking-[-0.03em] text-primary">Where your calculation runs.</h2><p className="mt-2 max-w-2xl text-[13px] leading-6 text-secondary">Select a route to see what executes where and what the application can promise.</p></div>
          <div aria-label="Compute paths" className="flex rounded-md border border-default bg-surface p-1">
            {(["hosted", "fem"] as const).map((id) => <button key={id} type="button" aria-pressed={activePath === id} onClick={() => setActivePath(id)} className={activePath === id ? "rounded-sm bg-accent px-3 py-2 font-mono text-[10px] font-semibold text-base" : "rounded-sm px-3 py-2 font-mono text-[10px] text-secondary hover:text-primary"}>{id === "hosted" ? "Hosted analytical" : "External FEM"}</button>)}
          </div>
        </div>
        <div className="mt-5"><ComputePath id={activePath} /></div>
      </section>}

      <section ref={resultsRef} className="py-8">
        {term && <p role="status" className="mb-5 font-mono text-[11px] text-tertiary">{chapters.length} chapter{chapters.length === 1 ? "" : "s"} matched “{query}”.</p>}
        {chapters.map((chapter, chapterIndex) => {
          const Icon = iconByChapter[chapter.id] ?? BookOpen;
          // O número é o do capítulo no relatório inteiro, não a posição na
          // lista filtrada: buscar "Docker" mostrava o capítulo 08 rotulado
          // como "01", contradizendo a própria pílula de navegação.
          const chapterNumber = String(INFO_CHAPTERS.indexOf(chapter) + 1).padStart(2, "0");
          return <article key={chapter.id} id={chapter.id} data-guide={chapter.id === "physics" ? "info-equations" : undefined} className="scroll-mt-20 border-t border-default py-8 first:border-t-0">
            <header className="grid gap-4 lg:grid-cols-[230px_minmax(0,1fr)]">
              <div className="flex gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-accent-glow bg-accent-subtle"><Icon size={15} className="text-accent" /></span><div><MicroLabel>{chapterNumber} · {chapter.kicker}</MicroLabel><h2 className="mt-1 text-[length:var(--text-xl)] font-semibold tracking-[-0.025em] text-primary">{chapter.title}</h2></div></div>
              <p className="max-w-3xl text-[13px] leading-6 text-secondary">{chapter.summary}</p>
            </header>
            <div className="mt-6 grid gap-3 lg:ml-[230px]">
              {chapter.blocks.map((block) => <details key={block.title} className="group rounded-lg border border-subtle bg-surface" open={chapterIndex < 2}><summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-4"><span className="text-[13px] font-semibold text-primary">{block.title}</span><ChevronDown size={15} className="shrink-0 text-tertiary transition-transform group-open:rotate-180" /></summary><div className="border-t border-subtle px-4 pb-4 pt-3"><div className="max-w-3xl space-y-3 text-[12px] leading-6 text-secondary">{block.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}</div>{block.formula && <div className="mt-4 overflow-x-auto rounded-md border border-accent-glow bg-base px-4 py-3"><MicroLabel>Model expression</MicroLabel><pre className="mt-2 whitespace-pre-wrap font-mono text-[12px] leading-6 text-accent">{block.formula}</pre>{block.symbols && <p className="mt-2 text-[11px] leading-5 text-secondary">{block.symbols}</p>}</div>}{block.bullets && <ul className="mt-4 grid gap-2 sm:grid-cols-2">{block.bullets.map((item) => <li key={item} className="flex gap-2 text-[11px] leading-5 text-secondary"><ArrowRight size={12} className="mt-1 shrink-0 text-accent" />{item}</li>)}</ul>}{block.source && <p className="mt-4 border-l-2 border-accent-warm pl-3 font-mono text-[10px] leading-5 text-tertiary">Implementation · {block.source}</p>}</div></details>)}
              {chapter.id === "architecture" && <ArchitectureExplorer />}
              {chapter.id === "services" && <ServicesLedger />}
            </div>
          </article>;
        })}
        {chapters.length === 0 && <div className="rounded-lg border border-default bg-surface p-8 text-center"><Search className="mx-auto text-tertiary" /><p className="mt-3 text-sm text-primary">No report chapter matched this search.</p><button type="button" data-liquid className="mt-4 rounded-md border border-default px-3 py-2 text-[11px] text-accent" onClick={() => setQuery("")}>Show all chapters</button></div>}
      </section>

      <section id="glossary" className="border-t border-default py-8">
        <MicroLabel>Symbols and units</MicroLabel><h2 className="mt-1 text-[length:var(--text-xl)] font-semibold text-primary">Glossary for the equations and result panels.</h2>
        <div className="mt-5 overflow-x-auto border-y border-subtle"><table className="w-full min-w-[640px] border-collapse text-left"><thead className="font-mono text-[10px] uppercase tracking-[0.12em] text-tertiary"><tr><th className="px-3 py-3">Symbol</th><th className="px-3 py-3">Meaning</th><th className="px-3 py-3">Description</th><th className="px-3 py-3">SI unit</th></tr></thead><tbody>{INFO_GLOSSARY.map((entry) => <tr key={entry.symbol} className="border-t border-subtle"><td className="px-3 py-3 font-mono text-[12px] text-accent">{entry.symbol}</td><td className="px-3 py-3 text-[12px] text-primary">{entry.name}</td><td className="px-3 py-3 text-[11px] leading-5 text-secondary">{entry.description}</td><td className="px-3 py-3 font-mono text-[11px] text-tertiary">{entry.unit ?? "Not applicable"}</td></tr>)}</tbody></table></div>
      </section>

      <section id="source-library" data-guide="info-references" className="border-t border-default py-8">
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]"><div><MicroLabel>Traceable sources</MicroLabel><h2 className="mt-1 text-[length:var(--text-xl)] font-semibold text-primary">References and implementation workspaces.</h2><div className="mt-5 divide-y divide-subtle border-y border-subtle">{INFO_REFERENCES.map((reference) => <a key={reference.id} href={reference.href} target="_blank" rel="noreferrer" className="group flex gap-3 py-4"><span className="font-mono text-[10px] text-accent">{reference.id}</span><span className="min-w-0 flex-1"><span className="block text-[12px] text-primary group-hover:text-accent">{reference.title} <ExternalLink className="inline h-3 w-3" /></span><span className="mt-1 block text-[11px] leading-5 text-secondary">{[reference.authors, reference.year, reference.kind].filter(Boolean).join(" · ")}</span></span></a>)}</div></div><aside className="rounded-lg border border-default bg-surface p-4"><MicroLabel>Continue in the product</MicroLabel><div className="mt-3 space-y-2">{INFO_WORKSPACES.map((workspace) => <Link key={workspace.href} href={workspace.href} data-liquid className="block rounded-md border border-subtle bg-elevated p-3"><span className="flex items-center justify-between text-[12px] font-medium text-primary">{workspace.title}<ArrowDown size={13} className="-rotate-90 text-accent" /></span><span className="mt-1 block text-[11px] leading-5 text-secondary">{workspace.description}</span></Link>)}</div></aside></div>
      </section>
    </main>
  );
}
