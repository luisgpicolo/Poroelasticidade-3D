import { ArrowUpRight } from "lucide-react";

export function AuthorFooter() {
  return (
    <footer className="border-x border-b border-subtle bg-black px-6 py-9 sm:px-10" aria-label="About the developer">
      <div className="flex flex-col justify-between gap-7 md:flex-row md:items-end">
        <div className="min-w-0">
          <p className="font-mono text-[length:var(--text-2xs)] uppercase tracking-widest text-accent">Developed by</p>
          <p className="mt-3 text-[length:var(--text-xl)] font-semibold text-primary">Luís Gustavo Picolo</p>
          <p className="mt-2 text-[length:var(--text-sm)] text-secondary">Petroleum Engineer · University of São Paulo</p>
          <p className="mt-2 max-w-[65ch] text-[length:var(--text-xs)] leading-relaxed text-tertiary">Ongoing MBAs in Software Engineering and Data Science &amp; Analytics · USP/ESALQ</p>
        </div>
        {/* O link apontava para o repositório do projeto, que responde 404 ao
            público (repositório privado). Um "Explore the project" que leva a
            uma página de erro é pior do que não ter link: aqui ele leva ao
            perfil, que existe, e o rótulo diz exatamente para onde vai. */}
        <a href="https://github.com/luisgpicolo" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 shrink-0 items-center gap-2 self-start text-[length:var(--text-sm)] text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
          GitHub profile <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      </div>
      <p className="mt-7 border-t border-subtle pt-5 font-mono text-[length:var(--text-2xs)] leading-relaxed text-tertiary">Poro3D · Poroelasticity, scientific computing and reservoir engineering</p>
    </footer>
  );
}
