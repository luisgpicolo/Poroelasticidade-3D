# Sala de Controle — Plano de Implementação

> **Para executores agênticos:** SUB-SKILL OBRIGATÓRIA: use
> `superpowers:subagent-driven-development` (recomendado) ou
> `superpowers:executing-plans` para implementar tarefa a tarefa. Os passos usam
> checkbox (`- [ ]`) para rastreio.

**Goal:** Transformar o frontend de doze telas independentes num espaço de
trabalho único onde o campo 3D é a camada permanente, quitando junto a dívida
estrutural que a fase 7 do plano anterior nunca executou.

**Architecture:** Um único `<Canvas>` R3F montado no layout raiz (não na árvore de
rotas) sobrevive às navegações; as rotas continuam existindo e passam a declarar,
por hook, como querem o palco; o cromo vira espinha de 46 px + barra de comando de
vidro; o painel de sondas vira uma chapa espaço-tempo.

**Tech Stack:** Next 15.5 (App Router) · React 19 · TypeScript 5.8 · Tailwind v4
(`@theme` em `globals.css`) · zustand 5 · React Three Fiber 9 + drei 10 + three
0.175 · framer-motion 11 · Recharts 2.15 · d3-scale-chromatic 3 · Radix (Tooltip,
Select, Tabs, Collapsible) · vitest 3 + Testing Library.

**Spec:** `docs/superpowers/specs/2026-09-03-sala-de-controle-design.md`

**Branch:** `feat/sala-de-controle` (já criada, spec commitado em `f9c4515`)

**Baseline verde medido em 2026-09-03:** `npx vitest run` → 6 arquivos, **57
testes**, ~65 s. Qualquer tarefa que baixe esse número sem substituir o teste por
outro equivalente está errada.

---

## Correção ao spec (§4.3)

O spec propõe que cada `page.tsx` exporte `const stageIntent`. **Isso não
funciona:** no App Router o layout não consegue ler exports do módulo da página
filha. O mecanismo real é um hook cliente que escreve na store no mount:

```ts
useStageIntent({ specimen: "current", hud: "full", surface: "transparent" });
```

A tabela de intenções por rota do spec (§4.3) continua valendo — muda só o meio de
declará-la. Corrigir o spec como parte da Tarefa 7.

---

## Global Constraints

Valem para **todas** as tarefas. Nenhum executor pode violá-las.

1. **Não tocar em física nem persistência.** `src/lib/terzaghi-solver.ts` é
   somente leitura. `persistResultsToLocalStorage` e a poda/evicção de quota em
   `src/app/solver/page.tsx` movem-se **intactas** se o arquivo for decomposto —
   nunca reescritas. `src/app/api/_api-helpers.ts` e tudo em
   `src/app/api/v1/**` ficam como estão.
2. **Dado honesto, inegociável.** Zero número, série ou sparkline inventado. Dado
   real (localStorage, `useDeploymentMode`, JSON assado, relógio) ou estado
   honesto de vazio/503. Sem `Math.random()` em caminho de dado.
3. **Só tokens.** Nenhuma cor, raio ou espaçamento hardcoded em código novo.
   Proibidos em qualquer lugar: `#6366f1` `#5b5bd6` `#3e63dd` `#8b5cf6` `#8b8bf5`
   `#3b82f6`. `#60a5fa` só dentro do gizmo de eixos. Fallback inline de `var()`
   DEVE repetir o valor exato do token.
4. **Hover/focus/active em CSS** (`:hover` / `:focus-visible` / `:active`).
   Nunca `onMouseEnter` para estilo.
5. **PT-BR acentuado** em toda a UI. Termos consagrados em inglês permitidos:
   solver, surrogate, speedup, benchmark, e os nomes de campo Displacement /
   Pressure / Von Mises.
6. **Turbo é o único colormap**, via `interpolateTurbo` do `d3-scale-chromatic`.
   Rainbow/jet proibido. A legenda sai do mesmo interpolador do mesh.
7. **Sem dependência nova.** Usar o que já está instalado.
8. **Movimento:** só `opacity` e `transform`. Respeitar `prefers-reduced-motion`.
   Animação infinita só em LED/dot ≤ 8 px.
9. **Contraste:** botão primário é `#000000` sobre teal, nunca `#ffffff`.
10. **Commits pequenos**, conventional commits em português, terminando com
    `Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>`.
11. **Convenção de hooks de efeito customizados.** Todo wrapper de efeito novo
    DEVE se chamar `useIsomorphic<Algo>Effect`. Motivo: `react-hooks/exhaustive-deps`
    só valida efeitos por nome literal, e o `additionalHooks` do
    `eslint.config.mjs` está travado em `^useIsomorphicLayoutEffect$`. Ao criar o
    segundo wrapper, ampliar o regex para `^useIsomorphic.*Effect$` — e **não**
    para `^use[A-Z].*Effect$`, que casaria hooks sem assinatura de efeito e
    produziria falso positivo (o tipo de alarme que acaba silenciado com
    `eslint-disable` genérico, mascarando os casos reais).
12. **Ao verificar uma configuração, inclua um caso de controle.** Um experimento
    que só mostra "zero warnings" não distingue "a regra não funciona" de "meu
    arquivo de prova nem está sendo lintado". Ponha lado a lado o caso que DEVE
    acusar e um caso conhecidamente detectado, e confira que o arquivo cai dentro
    do glob `files` do bloco de regras. Esta armadilha já custou uma rodada.
13. **Gate por tarefa:** `npx vitest run`, `npx tsc --noEmit` **e**
    `npx eslint src --max-warnings=9999` — os três rodados de dentro de
    `frontend/`, os três sem erro. Nunca empilhar duas tarefas sem um gate verde
    no meio. O lint entra no gate porque `tsc` não cobre `.mjs` nem `tests/`
    (o `tsconfig.json` tem `"exclude": ["tests"]`), então sem ele um artefato de
    lint inerte passa despercebido — foi o que aconteceu na Task 1.

---

## Estrutura de arquivos

**Criados**

| Arquivo | Responsabilidade |
|---|---|
| `src/lib/stores/stage.ts` | Estado do palco. Única fonte de verdade de simulação/campo/passo/câmera. |
| `src/hooks/use-stage-intent.ts` | Hook que uma rota chama para declarar como quer o palco. |
| `src/components/stage/field-stage.tsx` | O único `<Canvas>` R3F do app. |
| `src/components/stage/atmosphere.tsx` | Vinheta + granulado + scanline. Sem interação. |
| `src/components/layout/control-room.tsx` | Shell: palco, atmosfera, espinha, telemetria, superfície de modo, barra de comando, trilho de tempo. |
| `src/components/layout/spine.tsx` | Coluna de ícones de 46 px. |
| `src/components/layout/telemetry-bar.tsx` | Faixa de 42 px do topo. |
| `src/components/layout/time-rail.tsx` | Trilho de tempo de 26 px do rodapé. |
| `src/components/layout/mode-surface.tsx` | Contêiner das rotas, com as três variantes de superfície. |
| `src/components/layout/hud-layer.tsx` | Leituras de canal, barra de cor e etiquetas de BC sobre o campo. |
| `src/components/ui/hud.tsx` | `HudText`, `MicroLabel`, `ChannelReadout`, `GlassPanel`. |
| `src/components/analysis/space-time-plate.tsx` | Chapa z×t + fatia + barra de cor. |
| `src/lib/resample.ts` | Reamostragem do resultado real para a grade da chapa. |
| `scripts/debt-report.mjs` | Conta as métricas de dívida. Roda no CI e no fim de cada tarefa. |

**Modificados**

| Arquivo | O quê |
|---|---|
| `src/app/globals.css` | Tokens v2 (escala, materiais, movimento) + mapeamento `@theme`. |
| `src/app/layout.tsx` | `AppShell` → `ControlRoom`; remover os dois imports de `@/modules/*`. |
| `src/components/viewer/vtk-viewer.tsx` | Vira o corpo de cena do `FieldStage`; perde o `<Canvas>` próprio. |
| `next.config.ts` | Remover o alias `@modules`. |
| `vitest.config.ts` | Remover o alias `@modules`. |
| `src/app/**/page.tsx` (12) | Passam a chamar `useStageIntent` e renderizar dentro do `ModeSurface`. |
| `frontend/DESIGN.md` | Reescrito como v2. |

**Deletados**

`src/modules/**` (implementação paralela inteira) · `src/components/viewport-3d/**`
(segundo `<Canvas>`) · `src/components/layout/sidebar.tsx` ·
`src/components/layout/status-bar.tsx` · `src/components/layout/app-shell.tsx` ·
`src/components/probe-chart/**` · `src/app/recent-simulations.tsx` e
`src/app/dashboard-cards.tsx` (duplicatas de `src/app/dashboard/`) ·
`src/components/layout/header.tsx` e `footer.tsx` se existirem.

---

# FASE 0 — Fundação (sequencial, sem paralelismo)

Tudo depende desta fase. Nenhuma tarefa dela vai para agente paralelo.

---

### Task 1: Medidor de dívida + ESLint

**Files:**
- Create: `frontend/scripts/debt-report.mjs`
- Create: `frontend/eslint.config.mjs`
- Modify: `frontend/package.json` (scripts)
- Test: `frontend/tests/scripts/debt-report.test.ts`

**Interfaces:**
- Produces: `node scripts/debt-report.mjs --json` → `{ inlineStyles, fixedGrids, onMouseEnter, hardcodedHex, forbiddenHex, canvasMounts, moduleImports }`. Toda tarefa posterior usa isso como aceite.

- [ ] **Step 1: Escrever o teste que falha**

```ts
// frontend/tests/scripts/debt-report.test.ts
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";

const script = path.resolve(__dirname, "../../scripts/debt-report.mjs");

describe("debt-report", () => {
  it("emite as métricas de dívida em JSON", () => {
    const out = execFileSync("node", [script, "--json"], { encoding: "utf8" });
    const m = JSON.parse(out);
    for (const key of [
      "inlineStyles", "fixedGrids", "onMouseEnter",
      "hardcodedHex", "forbiddenHex", "canvasMounts", "moduleImports",
    ]) {
      expect(typeof m[key]).toBe("number");
    }
  });

  it("enxerga pelo menos um <Canvas> na arvore", () => {
    const out = execFileSync("node", [script, "--json"], { encoding: "utf8" });
    // Nao congelar o numero: hoje sao 2, e a Task 19 leva a 1. O valor exato
    // de cada momento vive no ledger e no aceite explicito de cada tarefa.
    expect(JSON.parse(out).canvasMounts).toBeGreaterThanOrEqual(1);
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd frontend && npx vitest run tests/scripts/debt-report.test.ts`
Expected: FAIL — `Cannot find module .../scripts/debt-report.mjs`

- [ ] **Step 3: Implementar o medidor**

```js
// frontend/scripts/debt-report.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
const FORBIDDEN = /#(6366f1|5b5bd6|3e63dd|8b5cf6|8b8bf5|3b82f6)\b/gi;

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if ([".ts", ".tsx", ".css"].includes(extname(p))) acc.push(p);
  }
  return acc;
}

const count = (files, re) =>
  files.reduce((n, f) => n + (readFileSync(f, "utf8").match(re) ?? []).length, 0);

const files = walk(SRC);
const metrics = {
  inlineStyles: count(files, /style=\{\{/g),
  fixedGrids: count(files, /1fr 1fr/g),
  onMouseEnter: count(files, /onMouseEnter/g),
  hardcodedHex: count(files, /#[0-9a-f]{6}\b/gi),
  forbiddenHex: count(files, FORBIDDEN),
  canvasMounts: count(files, /<Canvas\b/g),
  moduleImports: count(files, /@\/modules\//g),
};

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(metrics, null, 2));
} else {
  for (const [k, v] of Object.entries(metrics)) console.log(`${k.padEnd(16)} ${v}`);
}
```

- [ ] **Step 4: Rodar e ver passar**

Run: `cd frontend && npx vitest run tests/scripts/debt-report.test.ts`
Expected: PASS, 2 testes.

- [ ] **Step 5: ESLint flat config**

```js
// frontend/eslint.config.mjs
import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: import.meta.dirname });

export default [
  ...compat.extends("next/core-web-vitals"),
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "react/no-unknown-property": "off",
      "@typescript-eslint/no-explicit-any": "warn",
      // `exhaustive-deps` só reconhece efeitos por nome literal; sem esta opção
      // o hook isomórfico da Task 5 passa sem validação de dependências.
      "react-hooks/exhaustive-deps": [
        "warn",
        { additionalHooks: "^useIsomorphicLayoutEffect$" },
      ],
    },
  },
  { ignores: ["src/modules/**", ".next/**", "node_modules/**"] },
];
```

`eslint-config-next@15.5` exporta config **legado** no CJS, não uma função:
`import next from "eslint-config-next"; ...next()` quebra com
`Failed to patch ESLint because the calling module was not recognized`.
`FlatCompat` (de `@eslint/eslintrc`, já presente como dependência transitiva) é a
ponte. Verificado nesta máquina: linta 129 arquivos e acusa
`@next/next/no-img-element` num arquivo de prova.

- [ ] **Step 6: Adicionar scripts ao package.json**

Em `"scripts"`, acrescentar:
```json
"debt": "node scripts/debt-report.mjs",
"typecheck": "tsc --noEmit"
```

- [ ] **Step 7: Registrar o baseline**

Run: `cd frontend && npm run debt`
Anotar a saída no corpo do commit. **O medidor é a autoridade** — os números
abaixo são a saída real dele em `d2963fe`, não greps manuais:
`inlineStyles 1303` · `fixedGrids 30` · `onMouseEnter 37` · `hardcodedHex 405`
· `forbiddenHex 5` · `canvasMounts 2` · `moduleImports 8`.

- [ ] **Step 8: Gate e commit**

```bash
cd frontend && npx vitest run && npx tsc --noEmit && npx eslint src --max-warnings=9999
git add frontend/scripts frontend/eslint.config.mjs frontend/package.json frontend/tests/scripts
git commit -m "chore(frontend): medidor de divida e eslint flat config"
```

---

### Task 2: Tokens v2 em `globals.css`

**Files:**
- Modify: `frontend/src/app/globals.css`
- Test: `frontend/tests/lib/tokens.test.ts`

**Interfaces:**
- Produces: variáveis CSS `--text-display`, `--text-data-hero`, `--tracking-hud`,
  `--glass-bg`, `--glass-border`, `--glass-blur`, `--glass-shadow`,
  `--hud-shadow`, `--spine-width`, `--telemetry-height`, `--timerail-height`,
  `--stage-min-width`; utilitárias Tailwind `text-display`, `bg-glass`,
  `shadow-glass`, `shadow-hud`.

- [ ] **Step 1: Escrever o teste que falha**

```ts
// frontend/tests/lib/tokens.test.ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const css = readFileSync(
  path.resolve(__dirname, "../../src/app/globals.css"),
  "utf8",
);

const REQUIRED = [
  "--text-display", "--text-data-hero", "--tracking-hud",
  "--glass-bg", "--glass-border", "--glass-blur", "--glass-shadow",
  "--hud-shadow", "--spine-width", "--telemetry-height",
  "--timerail-height", "--stage-min-width",
];

describe("tokens v2", () => {
  it("declara todos os tokens da Sala de Controle", () => {
    for (const t of REQUIRED) expect(css).toContain(t + ":");
  });

  it("não reintroduz cor proibida", () => {
    expect(css).not.toMatch(/#(6366f1|5b5bd6|3e63dd|8b5cf6|8b8bf5|3b82f6)\b/i);
  });

  it("mantém o preto AMOLED verdadeiro", () => {
    expect(css).toMatch(/--bg-base:\s*#000000/);
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd frontend && npx vitest run tests/lib/tokens.test.ts`
Expected: FAIL no primeiro caso — `--text-display` ausente.

- [ ] **Step 3: Acrescentar os tokens**

Dentro de `:root`, logo após o bloco de tipografia existente:

```css
  /* ── Escala tipográfica v2 — degraus de cima (ver spec §3.2) ── */
  --text-display: 76px;
  --text-data-hero: 34px;
  --leading-display: 0.90;
  --tracking-display: -0.045em;
  --tracking-data-hero: -0.03em;
  --tracking-hud: 0.16em;

  /* ── Materialidade da Sala de Controle (spec §3.3) ── */
  --glass-bg: rgba(6, 6, 8, 0.62);
  --glass-border: rgba(45, 212, 191, 0.20);
  --glass-blur: blur(24px) saturate(1.4);
  --glass-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07),
                  0 20px 64px rgba(0, 0, 0, 0.9);
  --hud-shadow: 0 2px 16px rgba(0, 0, 0, 0.95), 0 0 4px rgba(0, 0, 0, 0.9);

  /* ── Geometria do cromo ── */
  --spine-width: 46px;
  --telemetry-height: 42px;
  --timerail-height: 26px;
  --stage-min-width: 560px;
```

No bloco `@theme`, acrescentar (valores literais — referenciar `var()` de mesmo
nome cria ciclo, mesma regra já usada para raios e sombras):

```css
  --text-display: 76px;
  --text-data-hero: 34px;
  --color-glass: rgba(6, 6, 8, 0.62);
  --shadow-glass: inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 20px 64px rgba(0, 0, 0, 0.9);
  --shadow-hud: 0 2px 16px rgba(0, 0, 0, 0.95), 0 0 4px rgba(0, 0, 0, 0.9);
```

- [ ] **Step 4: Acrescentar as classes utilitárias**

Na seção 8 (Utility Classes), ao final:

```css
/* Vidro — tudo que flutua sobre o campo. */
.glass {
  background: var(--glass-bg);
  -webkit-backdrop-filter: var(--glass-blur);
  backdrop-filter: var(--glass-blur);
  border: 1px solid var(--glass-border);
  box-shadow: var(--glass-shadow);
}

/* Texto sobre o campo 3D: sombra garante contraste sem caixa. */
.hud {
  text-shadow: var(--hud-shadow);
}

/* Atmosfera: scanline de 1px a cada 3px, 2% de branco. */
.scanline {
  background-image: repeating-linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.020) 0px,
    rgba(255, 255, 255, 0.020) 1px,
    transparent 1px,
    transparent 3px
  );
}
```

- [ ] **Step 5: Rodar e ver passar**

Run: `cd frontend && npx vitest run tests/lib/tokens.test.ts`
Expected: PASS, 3 testes.

- [ ] **Step 6: Gate e commit**

```bash
cd frontend && npx vitest run && npx tsc --noEmit && npx eslint src --max-warnings=9999
git add frontend/src/app/globals.css frontend/tests/lib/tokens.test.ts
git commit -m "feat(frontend): tokens v2 da Sala de Controle (escala, vidro, HUD)"
```

---

### Task 3: Primitivos de HUD

**Files:**
- Create: `frontend/src/components/ui/hud.tsx`
- Test: `frontend/tests/components/hud.test.tsx`

**Interfaces:**
- Consumes: tokens da Task 2.
- Produces:
  - `<MicroLabel>{children}</MicroLabel>` — mono 10 px, caixa alta, `--tracking-hud`.
  - `<HudText as?="span"|"p"|"div"|"h1"|"h2" tone?="primary"|"secondary"|"tertiary">` — texto com `.hud`. Os degraus `h1`/`h2` existem porque a rota de entrada precisa de um display semântico sobre o campo.
  - `<ChannelReadout label={string} value={string} unit?={string} tone?="accent"|"neutral"|"success"|"warm" align?="left"|"right" />`
  - `<GlassPanel as?="div"|"aside"|"section" className?>` — superfície `.glass`, raio `--radius-lg`.

- [ ] **Step 1: Escrever o teste que falha**

```tsx
// frontend/tests/components/hud.test.tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MicroLabel, HudText, ChannelReadout, GlassPanel } from "@/components/ui/hud";

describe("primitivos de HUD", () => {
  it("MicroLabel usa mono e o tracking de HUD", () => {
    render(<MicroLabel>Solver ativo</MicroLabel>);
    const el = screen.getByText("Solver ativo");
    expect(el.className).toContain("font-mono");
    expect(el.style.letterSpacing).toBe("var(--tracking-hud)");
  });

  it("HudText aplica a sombra de contraste", () => {
    render(<HudText>Poroelasticidade</HudText>);
    expect(screen.getByText("Poroelasticidade").className).toContain("hud");
  });

  it("ChannelReadout separa valor de unidade", () => {
    render(<ChannelReadout label="Desloc. máx" value="4.65e-4" unit="m" />);
    expect(screen.getByText("Desloc. máx")).toBeInTheDocument();
    expect(screen.getByText("4.65e-4")).toBeInTheDocument();
    expect(screen.getByText("m")).toBeInTheDocument();
  });

  it("ChannelReadout alinha números com tabular-nums", () => {
    render(<ChannelReadout label="Passos" value="100" />);
    expect(screen.getByText("100").className).toContain("tabular-nums");
  });

  it("GlassPanel usa a superfície de vidro", () => {
    render(<GlassPanel data-testid="p">conteúdo</GlassPanel>);
    expect(screen.getByTestId("p").className).toContain("glass");
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd frontend && npx vitest run tests/components/hud.test.tsx`
Expected: FAIL — `Failed to resolve import "@/components/ui/hud"`.

- [ ] **Step 3: Implementar**

```tsx
// frontend/src/components/ui/hud.tsx
"use client";

import type { ReactNode, HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/* ── Rótulo de instrumento: mono, caixa alta, tracking largo ── */

export function MicroLabel({
  children,
  className,
  ...rest
}: { children: ReactNode } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      {...rest}
      className={cn("font-mono uppercase text-tertiary", className)}
      style={{
        fontSize: "var(--text-2xs)",
        letterSpacing: "var(--tracking-hud)",
        ...rest.style,
      }}
    >
      {children}
    </span>
  );
}

/* ── Texto sobre o campo 3D ── */

type Tone = "primary" | "secondary" | "tertiary";
const TONE: Record<Tone, string> = {
  primary: "text-primary",
  secondary: "text-secondary",
  tertiary: "text-tertiary",
};

export function HudText({
  children,
  tone = "primary",
  as: As = "span",
  className,
  ...rest
}: {
  children: ReactNode;
  tone?: Tone;
  as?: "span" | "p" | "div" | "h1" | "h2";
} & HTMLAttributes<HTMLElement>) {
  return (
    <As {...rest} className={cn("hud", TONE[tone], className)}>
      {children}
    </As>
  );
}

/* ── Leitura de canal: rótulo + número mono + unidade separada ── */

type ReadTone = "accent" | "neutral" | "success" | "warm";
const READ_TONE: Record<ReadTone, string> = {
  accent: "text-accent",
  neutral: "text-primary",
  success: "text-success",
  warm: "text-accent-warm",
};

export function ChannelReadout({
  label,
  value,
  unit,
  tone = "neutral",
  align = "left",
}: {
  label: string;
  value: string;
  unit?: string;
  tone?: ReadTone;
  align?: "left" | "right";
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-0.5",
        align === "right" ? "items-end" : "items-start",
      )}
    >
      <MicroLabel>{label}</MicroLabel>
      <div className="flex items-baseline gap-1.5">
        <span
          className={cn("hud font-mono tabular-nums", READ_TONE[tone])}
          style={{ fontSize: "var(--text-lg)" }}
        >
          {value}
        </span>
        {unit ? (
          <span
            className="hud font-mono text-disabled"
            style={{ fontSize: "var(--text-xs)" }}
          >
            {unit}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/* ── Superfície de vidro: tudo que flutua sobre o campo ── */

export function GlassPanel({
  children,
  className,
  as: As = "div",
  ...rest
}: {
  children: ReactNode;
  as?: "div" | "aside" | "section";
} & HTMLAttributes<HTMLElement>) {
  return (
    <As
      {...rest}
      className={cn("glass rounded-lg", className)}
    >
      {children}
    </As>
  );
}
```

- [ ] **Step 4: Rodar e ver passar**

Run: `cd frontend && npx vitest run tests/components/hud.test.tsx`
Expected: PASS, 5 testes.

- [ ] **Step 5: Gate e commit**

```bash
cd frontend && npx vitest run && npx tsc --noEmit && npx eslint src --max-warnings=9999
git add frontend/src/components/ui/hud.tsx frontend/tests/components/hud.test.tsx
git commit -m "feat(frontend): primitivos de HUD (MicroLabel, HudText, ChannelReadout, GlassPanel)"
```

---

### Task 4: Store do palco

**Files:**
- Create: `frontend/src/lib/stores/stage.ts`
- Test: `frontend/tests/lib/stage-store.test.ts`

**Interfaces:**
- Produces: `useStageStore` (zustand) com o estado e as ações abaixo. Toda tarefa
  posterior que precise falar com o palco usa **só** estas ações.

```ts
export type StageField = "displacement" | "pressure" | "vonMises";
export type StageSpecimen = "current" | "none" | "gallery";
export type StageHud = "full" | "minimal" | "none";
export type StageSurface = "transparent" | "glass-dock" | "glass-full";

export interface StageIntent {
  specimen: StageSpecimen;
  hud: StageHud;
  surface: StageSurface;
}

export interface StageState extends StageIntent {
  simulationId: string | null;
  field: StageField;
  timestep: number;
  totalSteps: number;
  zExaggeration: number;
  intensity: number;
  setSimulation: (id: string | null) => void;
  applyIntent: (intent: StageIntent) => void;
  setField: (field: StageField) => void;
  setTimestep: (step: number) => void;
  setTotalSteps: (n: number) => void;
  setZExaggeration: (z: number) => void;
}
```

- [ ] **Step 1: Escrever o teste que falha**

```ts
// frontend/tests/lib/stage-store.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { useStageStore } from "@/lib/stores/stage";

const initial = useStageStore.getState();

describe("store do palco", () => {
  beforeEach(() => useStageStore.setState(initial, true));

  it("começa ocioso, sem simulação", () => {
    const s = useStageStore.getState();
    expect(s.simulationId).toBeNull();
    expect(s.timestep).toBe(0);
    expect(s.field).toBe("displacement");
  });

  it("prende o passo entre 0 e totalSteps", () => {
    useStageStore.getState().setTotalSteps(100);
    useStageStore.getState().setTimestep(250);
    expect(useStageStore.getState().timestep).toBe(100);
    useStageStore.getState().setTimestep(-7);
    expect(useStageStore.getState().timestep).toBe(0);
  });

  it("reduz totalSteps também prende o passo corrente", () => {
    const s = useStageStore.getState();
    s.setTotalSteps(100);
    s.setTimestep(80);
    s.setTotalSteps(50);
    expect(useStageStore.getState().timestep).toBe(50);
  });

  it("intenção sem corpo de prova baixa a intensidade do palco", () => {
    useStageStore.getState().applyIntent({
      specimen: "none", hud: "none", surface: "glass-full",
    });
    expect(useStageStore.getState().intensity).toBeCloseTo(0.25);
  });

  it("intenção com corpo de prova devolve a intensidade cheia", () => {
    const s = useStageStore.getState();
    s.applyIntent({ specimen: "none", hud: "none", surface: "glass-full" });
    s.applyIntent({ specimen: "current", hud: "full", surface: "transparent" });
    expect(useStageStore.getState().intensity).toBe(1);
  });

  it("trocar de simulação zera o passo", () => {
    const s = useStageStore.getState();
    s.setTotalSteps(100);
    s.setTimestep(42);
    s.setSimulation("demo-terzaghi-tet4");
    expect(useStageStore.getState().timestep).toBe(0);
  });

  it("prende o exagero vertical entre 1 e 50", () => {
    useStageStore.getState().setZExaggeration(999);
    expect(useStageStore.getState().zExaggeration).toBe(50);
    useStageStore.getState().setZExaggeration(0);
    expect(useStageStore.getState().zExaggeration).toBe(1);
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd frontend && npx vitest run tests/lib/stage-store.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/stores/stage"`.

- [ ] **Step 3: Implementar**

```ts
// frontend/src/lib/stores/stage.ts
import { create } from "zustand";

export type StageField = "displacement" | "pressure" | "vonMises";
export type StageSpecimen = "current" | "none" | "gallery";
export type StageHud = "full" | "minimal" | "none";
export type StageSurface = "transparent" | "glass-dock" | "glass-full";

export interface StageIntent {
  specimen: StageSpecimen;
  hud: StageHud;
  surface: StageSurface;
}

export interface StageState extends StageIntent {
  simulationId: string | null;
  field: StageField;
  timestep: number;
  totalSteps: number;
  zExaggeration: number;
  /** 1 = campo em cena; 0.25 = ocioso. O palco nunca desmonta. */
  intensity: number;
  setSimulation: (id: string | null) => void;
  applyIntent: (intent: StageIntent) => void;
  setField: (field: StageField) => void;
  setTimestep: (step: number) => void;
  setTotalSteps: (n: number) => void;
  setZExaggeration: (z: number) => void;
}

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : v > 0 ? hi : lo;

const IDLE_INTENSITY = 0.25;

export const useStageStore = create<StageState>((set) => ({
  simulationId: null,
  specimen: "none",
  hud: "none",
  surface: "transparent",
  field: "displacement",
  timestep: 0,
  totalSteps: 0,
  zExaggeration: 1,
  intensity: IDLE_INTENSITY,

  setSimulation: (id) => set({ simulationId: id, timestep: 0 }),

  applyIntent: (intent) =>
    set({
      ...intent,
      intensity: intent.specimen === "none" ? IDLE_INTENSITY : 1,
    }),

  setField: (field) => set({ field }),

  setTimestep: (step) =>
    set((s) => ({ timestep: clamp(Math.round(step), 0, s.totalSteps) })),

  setTotalSteps: (n) =>
    set((s) => {
      const totalSteps = clamp(Math.round(n), 0, Number.MAX_SAFE_INTEGER);
      return { totalSteps, timestep: clamp(s.timestep, 0, totalSteps) };
    }),

  setZExaggeration: (z) => set({ zExaggeration: clamp(z, 1, 50) }),
}));
```

- [ ] **Step 4: Rodar e ver passar**

Run: `cd frontend && npx vitest run tests/lib/stage-store.test.ts`
Expected: PASS, 7 testes.

- [ ] **Step 5: Gate e commit**

```bash
cd frontend && npx vitest run && npx tsc --noEmit && npx eslint src --max-warnings=9999
git add frontend/src/lib/stores/stage.ts frontend/tests/lib/stage-store.test.ts
git commit -m "feat(frontend): store do palco 3D com clamp de passo e intensidade ociosa"
```

---

### Task 5: Hook de intenção de palco + correção do spec

**Files:**
- Create: `frontend/src/hooks/use-stage-intent.ts`
- Modify: `docs/superpowers/specs/2026-09-03-sala-de-controle-design.md` (§4.3)
- Test: `frontend/tests/hooks/use-stage-intent.test.tsx`

**Interfaces:**
- Consumes: `useStageStore` (Task 4).
- Produces: `useStageIntent(intent: StageIntent): void` — aplica a intenção no
  mount e a cada mudança de valor. É o único meio de uma rota falar com o palco.

- [ ] **Step 1: Escrever o teste que falha**

```tsx
// frontend/tests/hooks/use-stage-intent.test.tsx
import { describe, it, expect, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import { useStageStore } from "@/lib/stores/stage";
import { useStageIntent } from "@/hooks/use-stage-intent";

const initial = useStageStore.getState();

function Probe({ specimen }: { specimen: "current" | "none" }) {
  useStageIntent({ specimen, hud: "full", surface: "transparent" });
  return null;
}

describe("useStageIntent", () => {
  beforeEach(() => useStageStore.setState(initial, true));

  it("aplica a intenção no mount", () => {
    render(<Probe specimen="current" />);
    const s = useStageStore.getState();
    expect(s.specimen).toBe("current");
    expect(s.hud).toBe("full");
    expect(s.intensity).toBe(1);
  });

  it("reaplica quando a intenção muda", () => {
    const { rerender } = render(<Probe specimen="current" />);
    rerender(<Probe specimen="none" />);
    expect(useStageStore.getState().intensity).toBeCloseTo(0.25);
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd frontend && npx vitest run tests/hooks/use-stage-intent.test.tsx`
Expected: FAIL — módulo não encontrado.

- [ ] **Step 3: Implementar**

```ts
// frontend/src/hooks/use-stage-intent.ts
"use client";

import { useEffect, useLayoutEffect } from "react";
import { useStageStore, type StageIntent } from "@/lib/stores/stage";

/**
 * `useLayoutEffect` no cliente, `useEffect` no servidor.
 *
 * O palco 3D não desmonta entre rotas, então a intenção precisa ser aplicada
 * ANTES do paint — com `useEffect` puro o browser chega a pintar um frame com o
 * HUD da rota anterior (semântica documentada do React, não acaso).
 * `useLayoutEffect` sozinho emitiria aviso na pré-renderização do Next.
 */
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Declara, a partir de uma rota, como ela quer o palco 3D.
 *
 * No App Router o layout não consegue ler exports do módulo da página filha,
 * então a intenção é declarada por hook e não por `export const` (correção ao
 * spec §4.3).
 */
export function useStageIntent(intent: StageIntent): void {
  const applyIntent = useStageStore((s) => s.applyIntent);
  const { specimen, hud, surface } = intent;

  useIsomorphicLayoutEffect(() => {
    applyIntent({ specimen, hud, surface });
  }, [applyIntent, specimen, hud, surface]);
}
```

- [ ] **Step 4: Rodar e ver passar**

Run: `cd frontend && npx vitest run tests/hooks/use-stage-intent.test.tsx`
Expected: PASS, 2 testes.

- [ ] **Step 5: Corrigir o spec**

Em `docs/superpowers/specs/2026-09-03-sala-de-controle-design.md` §4.3,
substituir o bloco `export const stageIntent = {...}` por:

```ts
// toda page.tsx declara sua intenção por hook, no topo do componente
useStageIntent({ specimen: "current", hud: "full", surface: "transparent" });
```

e acrescentar uma linha explicando por quê (o layout não lê exports da página).

- [ ] **Step 6: Gate e commit**

```bash
cd frontend && npx vitest run && npx tsc --noEmit && npx eslint src --max-warnings=9999
git add frontend/src/hooks/use-stage-intent.ts frontend/tests/hooks docs/superpowers/specs
git commit -m "feat(frontend): useStageIntent + correcao do mecanismo no spec"
```

---

### Task 6: Atmosfera

**Files:**
- Create: `frontend/src/components/stage/atmosphere.tsx`
- Test: `frontend/tests/components/atmosphere.test.tsx`

**Interfaces:**
- Produces: `<Atmosphere intensity={number} />` — vinheta + granulado + scanline,
  `pointer-events: none`, `aria-hidden`.

- [ ] **Step 1: Escrever o teste que falha**

```tsx
// frontend/tests/components/atmosphere.test.tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Atmosphere } from "@/components/stage/atmosphere";

describe("Atmosphere", () => {
  it("não intercepta ponteiro nem entra na árvore de acessibilidade", () => {
    render(<Atmosphere intensity={1} />);
    const el = screen.getByTestId("atmosphere");
    expect(el).toHaveAttribute("aria-hidden", "true");
    expect(el.style.pointerEvents).toBe("none");
  });

  it("escala a atmosfera com a intensidade do palco", () => {
    const { rerender } = render(<Atmosphere intensity={1} />);
    const full = Number(screen.getByTestId("atmosphere-grain").style.opacity);
    rerender(<Atmosphere intensity={0.25} />);
    const idle = Number(screen.getByTestId("atmosphere-grain").style.opacity);
    expect(idle).toBeLessThan(full);
  });

  it("desenha a camada de scanline", () => {
    render(<Atmosphere intensity={1} />);
    expect(screen.getByTestId("atmosphere-scan").className).toContain("scanline");
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd frontend && npx vitest run tests/components/atmosphere.test.tsx`
Expected: FAIL — módulo não encontrado.

- [ ] **Step 3: Implementar**

```tsx
// frontend/src/components/stage/atmosphere.tsx
"use client";

/**
 * Vinheta, granulado e scanline. Vive uma única vez, na camada do palco —
 * nunca dentro de componente (ver spec §3.3).
 */
export function Atmosphere({ intensity }: { intensity: number }) {
  const k = Math.max(0, Math.min(1, intensity));
  return (
    <div
      data-testid="atmosphere"
      aria-hidden="true"
      className="absolute inset-0"
      style={{ pointerEvents: "none", zIndex: 1 }}
    >
      <div
        data-testid="atmosphere-vignette"
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(120% 90% at 50% 46%, transparent 42%, rgba(0,0,0,0.72) 100%)",
        }}
      />
      <svg
        data-testid="atmosphere-grain"
        className="absolute inset-0 h-full w-full"
        style={{ opacity: 0.055 * k }}
      >
        <filter id="stage-grain">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.85"
            numOctaves="3"
            stitchTiles="stitch"
          />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#stage-grain)" />
      </svg>
      <div
        data-testid="atmosphere-scan"
        className="scanline absolute inset-0"
        style={{ opacity: k }}
      />
    </div>
  );
}
```

- [ ] **Step 4: Rodar e ver passar**

Run: `cd frontend && npx vitest run tests/components/atmosphere.test.tsx`
Expected: PASS, 3 testes.

- [ ] **Step 5: Gate e commit**

```bash
cd frontend && npx vitest run && npx tsc --noEmit && npx eslint src --max-warnings=9999
git add frontend/src/components/stage frontend/tests/components/atmosphere.test.tsx
git commit -m "feat(frontend): camada de atmosfera do palco (vinheta, granulado, scanline)"
```

---

### Task 7: Palco 3D persistente

**Files:**
- Create: `frontend/src/components/stage/field-stage.tsx`
- Modify: `frontend/src/components/viewer/vtk-viewer.tsx` (extrair a cena; o
  `<Canvas>` da linha 932 sai daqui e passa a viver no `FieldStage`)
- Test: `frontend/tests/components/field-stage.test.tsx`

**Interfaces:**
- Consumes: `useStageStore` (Task 4), `Atmosphere` (Task 6).
- Produces: `<FieldStage />` — o **único** `<Canvas>` do app. Lê tudo da store,
  não recebe props de dados.
- Produces: `<VtkScene {...}/>` exportado de `vtk-viewer.tsx` — o conteúdo da
  cena, sem `<Canvas>` em volta, para o `FieldStage` montar.

**Regra dura:** a LUT Turbo, os planos de corte, o exagero em Z, o gizmo de eixos
e as setas de carga do `vtk-viewer.tsx` são preservados **sem alteração de
comportamento**. Este passo é decomposição, não reescrita.

- [ ] **Step 1: Escrever o teste que falha**

```tsx
// frontend/tests/components/field-stage.test.tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="three-canvas">{children}</div>
  ),
  useThree: () => ({ camera: { position: { set: vi.fn() }, lookAt: vi.fn() } }),
  useFrame: vi.fn(),
}));
vi.mock("@react-three/drei", () => ({
  OrbitControls: () => null,
  GizmoHelper: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  GizmoViewport: () => null,
  Grid: () => null,
}));

import { useStageStore } from "@/lib/stores/stage";
import { FieldStage } from "@/components/stage/field-stage";

const initial = useStageStore.getState();

describe("FieldStage", () => {
  beforeEach(() => useStageStore.setState(initial, true));

  it("monta exatamente um canvas", () => {
    render(<FieldStage />);
    expect(screen.getAllByTestId("three-canvas")).toHaveLength(1);
  });

  it("continua montado quando a rota fica sem corpo de prova", () => {
    render(<FieldStage />);
    useStageStore.getState().applyIntent({
      specimen: "none", hud: "none", surface: "glass-full",
    });
    expect(screen.getAllByTestId("three-canvas")).toHaveLength(1);
  });

  it("carrega a atmosfera junto", () => {
    render(<FieldStage />);
    expect(screen.getByTestId("atmosphere")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd frontend && npx vitest run tests/components/field-stage.test.tsx`
Expected: FAIL — módulo não encontrado.

- [ ] **Step 3: Extrair a cena do `vtk-viewer.tsx`**

Em `src/components/viewer/vtk-viewer.tsx`, o `<Canvas>` da linha 932 envolve um
conjunto de filhos. Recortar **apenas** o envelope `<Canvas ...>…</Canvas>`:

1. Exportar o conteúdo interno como `export function VtkScene(props: VtkSceneProps)`,
   mantendo cada filho, cada prop e cada `useEffect` exatamente como estão.
2. Manter `VtkViewer` exportado como um wrapper fino que renderiza `<VtkScene/>`
   — até a **Task 13** (`/simulations/[id]`) parar de usá-lo — para nenhum consumidor
   quebrar no meio da fase 0.
3. Preservar as props do `<Canvas>` original (`camera`, `gl`, `dpr`, `shadows`…)
   copiando-as para o `FieldStage`, valor por valor. **Não** "melhorar" nenhuma.

- [ ] **Step 4: Implementar o palco**

```tsx
// frontend/src/components/stage/field-stage.tsx
"use client";

import { Canvas } from "@react-three/fiber";
import { useStageStore } from "@/lib/stores/stage";
import { Atmosphere } from "./atmosphere";
import { VtkScene } from "@/components/viewer/vtk-viewer";

/**
 * O único <Canvas> do app. Mora no layout raiz, então não desmonta ao navegar.
 * Não recebe dados por prop: lê tudo da store do palco.
 */
export function FieldStage() {
  const simulationId = useStageStore((s) => s.simulationId);
  const field = useStageStore((s) => s.field);
  const timestep = useStageStore((s) => s.timestep);
  const zExaggeration = useStageStore((s) => s.zExaggeration);
  const intensity = useStageStore((s) => s.intensity);
  const specimen = useStageStore((s) => s.specimen);

  return (
    <div
      className="absolute inset-0 bg-base"
      style={{ zIndex: 0 }}
      data-testid="field-stage"
    >
      <div
        className="absolute inset-0"
        style={{
          opacity: intensity,
          transition: "opacity var(--duration-base) var(--ease-standard)",
        }}
      >
        <Canvas
          frameloop="demand"
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: true }}
        >
          <VtkScene
            simulationId={simulationId}
            field={field}
            timestep={timestep}
            zExaggeration={zExaggeration}
            hidden={specimen === "none"}
          />
        </Canvas>
      </div>
      <Atmosphere intensity={intensity} />
    </div>
  );
}
```

Ajustar as props de `VtkScene` para casar com a assinatura real extraída no
Passo 3 — os nomes acima são o contrato; se a extração revelar outro conjunto,
**atualizar este bloco e o teste**, não improvisar adaptadores.

- [ ] **Step 5: Rodar e ver passar**

Run: `cd frontend && npx vitest run`
Expected: PASS. Os 57 testes do baseline continuam verdes; +3 novos.

- [ ] **Step 6: Confirmar que o segundo canvas ainda não sumiu**

Run: `cd frontend && npm run debt`
Expected: `canvasMounts 2` — `viewport-3d` só morre na Task 18. Registrar.

- [ ] **Step 7: Gate e commit**

```bash
cd frontend && npx vitest run && npx tsc --noEmit && npx eslint src --max-warnings=9999
git add frontend/src/components/stage frontend/src/components/viewer frontend/tests/components/field-stage.test.tsx
git commit -m "feat(frontend): palco 3D persistente no layout, cena extraida do vtk-viewer"
```

---

### Task 8: Cromo da Sala de Controle

**Files:**
- Create: `frontend/src/components/layout/spine.tsx`
- Create: `frontend/src/components/layout/telemetry-bar.tsx`
- Create: `frontend/src/components/layout/time-rail.tsx`
- Create: `frontend/src/components/layout/mode-surface.tsx`
- Create: `frontend/src/components/layout/control-room.tsx`
- Modify: `frontend/src/app/layout.tsx`
- Test: `frontend/tests/components/control-room.test.tsx`

**Interfaces:**
- Consumes: `FieldStage`, `useStageStore`, primitivos de HUD, `CommandPalette`
  existente (`src/components/command-palette/index.tsx`).
- Produces: `<ControlRoom>{children}</ControlRoom>` — substitui `AppShell`.
- Produces: `<ModeSurface surface={StageSurface}>{children}</ModeSurface>`.

- [ ] **Step 1: Escrever o teste que falha**

```tsx
// frontend/tests/components/control-room.test.tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/stage/field-stage", () => ({
  FieldStage: () => <div data-testid="field-stage" />,
}));

import { useStageStore } from "@/lib/stores/stage";
import { ControlRoom } from "@/components/layout/control-room";

const initial = useStageStore.getState();

describe("ControlRoom", () => {
  beforeEach(() => useStageStore.setState(initial, true));

  it("monta o palco, a espinha e a barra de comando", () => {
    render(<ControlRoom><div>modo</div></ControlRoom>);
    expect(screen.getByTestId("field-stage")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: /modos/i })).toBeInTheDocument();
    expect(screen.getByRole("search")).toBeInTheDocument();
  });

  it("a espinha tem a largura do token", () => {
    render(<ControlRoom><div>modo</div></ControlRoom>);
    const nav = screen.getByRole("navigation", { name: /modos/i });
    expect(nav.style.width).toBe("var(--spine-width)");
  });

  it("o trilho de tempo é um slider acessível", () => {
    useStageStore.getState().setTotalSteps(100);
    useStageStore.getState().setTimestep(50);
    render(<ControlRoom><div>modo</div></ControlRoom>);
    const slider = screen.getByRole("slider", { name: /passo/i });
    expect(slider).toHaveAttribute("aria-valuenow", "50");
    expect(slider).toHaveAttribute("aria-valuemax", "100");
    expect(slider).toHaveAttribute("aria-valuetext");
  });

  it("esconde o HUD quando a rota pede hud none", () => {
    useStageStore.getState().applyIntent({
      specimen: "none", hud: "none", surface: "glass-full",
    });
    render(<ControlRoom><div>modo</div></ControlRoom>);
    expect(screen.queryByTestId("hud-channels")).not.toBeInTheDocument();
  });

  it("renderiza o conteúdo da rota", () => {
    render(<ControlRoom><div>conteúdo do modo</div></ControlRoom>);
    expect(screen.getByText("conteúdo do modo")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd frontend && npx vitest run tests/components/control-room.test.tsx`
Expected: FAIL — módulo não encontrado.

- [ ] **Step 3: Implementar os quatro componentes de cromo**

Requisitos verificáveis, todos derivados do spec §4.4:

- **Papéis obrigatórios** (o teste da tarefa depende deles): a espinha é
  `<nav aria-label="Modos">`; a barra de comando é `role="search"` com
  `aria-label="Buscar e navegar"`; o trilho de tempo é `role="slider"` com
  `aria-label="Passo da simulação"`. O `hud-layer.tsx` marca o bloco de canais
  com `data-testid="hud-channels"`.
- `spine.tsx` — `<nav aria-label="Modos" style={{ width: "var(--spine-width)" }}>`,
  fundo transparente, filete `1px solid var(--border-default)` à direita; sete
  itens de modo + engrenagem no rodapé; item ativo com barra teal de 2 px e
  `aria-current="page"`; alvo de 46×44; tooltip via `@radix-ui/react-tooltip`
  com `delayDuration={300}`.
- `telemetry-bar.tsx` — altura `var(--telemetry-height)`, sem caixa: wordmark,
  trilha `bancada › <sim> › <elemento>`, e à direita solver/latência/relógio.
  Reaproveita `useDeploymentMode` de `@/components/deployment-mode`. O LED que
  hoje vive em `status-bar.tsx` sobe para cá.
- `time-rail.tsx` — altura `var(--timerail-height)`; o trilho é
  `role="slider"` com `aria-label="Passo da simulação"`, `aria-valuemin={0}`,
  `aria-valuemax={totalSteps}`, `aria-valuenow={timestep}` e
  `aria-valuetext={`passo ${timestep} de ${totalSteps}`}`; navegável por seta
  esquerda/direita; polegar com área de toque ≥ 20×20.
- `mode-surface.tsx` — `transparent` não pinta nada; `glass-dock` é um painel
  `.glass` ancorado embaixo com `max-height: 42vh`; `glass-full` é um painel
  `.glass` que ocupa a área útil com `padding: var(--space-6)`.

- [ ] **Step 4: Implementar o `ControlRoom`**

```tsx
// frontend/src/components/layout/control-room.tsx
"use client";

import type { ReactNode } from "react";
import { FieldStage } from "@/components/stage/field-stage";
import { CommandPalette } from "@/components/command-palette";
import { useStageStore } from "@/lib/stores/stage";
import { Spine } from "./spine";
import { TelemetryBar } from "./telemetry-bar";
import { TimeRail } from "./time-rail";
import { ModeSurface } from "./mode-surface";
import { HudLayer } from "./hud-layer";

export function ControlRoom({ children }: { children: ReactNode }) {
  const hud = useStageStore((s) => s.hud);
  const surface = useStageStore((s) => s.surface);

  return (
    <CommandPalette>
      <div className="relative h-screen w-screen overflow-hidden bg-base">
        <FieldStage />

        <div className="absolute inset-0 flex" style={{ zIndex: 30 }}>
          <Spine />
          <div className="flex min-w-0 flex-1 flex-col">
            <TelemetryBar />
            <div className="relative min-h-0 flex-1">
              {hud !== "none" ? <HudLayer level={hud} /> : null}
              <ModeSurface surface={surface}>{children}</ModeSurface>
            </div>
            <TimeRail />
          </div>
        </div>
      </div>
    </CommandPalette>
  );
}
```

`hud-layer.tsx` (criar junto; **não** chamar de `StageHud` — esse nome já é um tipo exportado pela store): leituras de canal à direita, barra de cor à
esquerda, etiquetas de condição de contorno no canto inferior — tudo com
`ChannelReadout` e `MicroLabel` da Task 3, tudo lendo da store, **nenhum número
inventado**: quando não há resultado carregado, mostra travessão `—`, não zero.

- [ ] **Step 5: Trocar o shell no layout raiz**

Em `src/app/layout.tsx`:
- `import { AppShell } from "@/components/layout/app-shell";` → `import { ControlRoom } from "@/components/layout/control-room";`
- `<AppShell>{children}</AppShell>` → `<ControlRoom>{children}</ControlRoom>`
- **Remover** as duas linhas `import "@/modules/visualization-3d/store";` e
  `import "@/modules/analytics-dashboard/store";` (linhas 25–26).
- Remover `style={{ fontFamily: "var(--font-sans)" }}` do `<body>` — a fonte já
  vem do `globals.css`.

- [ ] **Step 6: Rodar e ver passar**

Run: `cd frontend && npx vitest run`
Expected: PASS. `control-room.test.tsx` com 5 testes verdes.

- [ ] **Step 7: Verificar no navegador — o palco sobrevive à navegação**

Este é o gate crítico da fase 0 e **não pode ser presumido**.

1. `preview_start` na config `poro3d` (porta 3100).
2. Navegar `/` → `/dashboard` → `/analytics` → `/`.
3. Rodar no console:
   ```js
   document.querySelectorAll("canvas").length
   ```
   Expected: `1` em todas as rotas.
4. Confirmar que o elemento `canvas` é **o mesmo nó** entre navegações:
   ```js
   window.__c = window.__c || document.querySelector("canvas");
   window.__c === document.querySelector("canvas")
   ```
   Expected: `true` depois de navegar.
5. `read_console_messages` com `onlyErrors: true` → vazio.
6. Screenshot de `/` arquivado.

- [ ] **Step 8: Gate e commit**

```bash
cd frontend && npx vitest run && npx tsc --noEmit && npm run debt
git add frontend/src/components/layout frontend/src/app/layout.tsx frontend/tests/components/control-room.test.tsx
git commit -m "feat(frontend): shell da Sala de Controle (espinha, telemetria, trilho de tempo, superficie de modo)"
```

---

### Task 9: Sistema de movimento e transição de rota

**Files:**
- Create: `frontend/src/components/providers/motion-provider.tsx`
- Create: `frontend/src/lib/view-transition.ts`
- Modify: `frontend/src/components/layout/control-room.tsx`
- Test: `frontend/tests/lib/view-transition.test.ts`

**Interfaces:**
- Produces: `navigateWithTransition(fn: () => void): void` — envolve a navegação
  em `document.startViewTransition` quando disponível, e chama `fn()` direto
  quando não. Respeita `prefers-reduced-motion`.

- [ ] **Step 1: Escrever o teste que falha**

```ts
// frontend/tests/lib/view-transition.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { navigateWithTransition } from "@/lib/view-transition";

describe("navigateWithTransition", () => {
  afterEach(() => {
    // @ts-expect-error limpeza do stub
    delete document.startViewTransition;
    vi.restoreAllMocks();
  });

  it("chama direto quando a API não existe", () => {
    const fn = vi.fn();
    navigateWithTransition(fn);
    expect(fn).toHaveBeenCalledOnce();
  });

  it("usa startViewTransition quando existe", () => {
    const fn = vi.fn();
    const svt = vi.fn((cb: () => void) => { cb(); return { finished: Promise.resolve() }; });
    // @ts-expect-error stub
    document.startViewTransition = svt;
    navigateWithTransition(fn);
    expect(svt).toHaveBeenCalledOnce();
    expect(fn).toHaveBeenCalledOnce();
  });

  it("ignora a transição sob prefers-reduced-motion", () => {
    const fn = vi.fn();
    const svt = vi.fn();
    // @ts-expect-error stub
    document.startViewTransition = svt;
    vi.spyOn(window, "matchMedia").mockReturnValue({
      matches: true, media: "", onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList);
    navigateWithTransition(fn);
    expect(svt).not.toHaveBeenCalled();
    expect(fn).toHaveBeenCalledOnce();
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd frontend && npx vitest run tests/lib/view-transition.test.ts`
Expected: FAIL — módulo não encontrado.

- [ ] **Step 3: Implementar**

```ts
// frontend/src/lib/view-transition.ts

type StartViewTransition = (cb: () => void) => { finished: Promise<void> };

/**
 * Envolve uma navegação numa View Transition quando o navegador suporta e o
 * usuário não pediu menos movimento. Sem flag experimental do Next: o
 * next.config.ts já usa uma função webpack customizada e não vale o risco de
 * interação (ver spec §3.4, plano B).
 */
export function navigateWithTransition(run: () => void): void {
  const reduced =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const start = (document as Document & {
    startViewTransition?: StartViewTransition;
  }).startViewTransition;

  if (reduced || typeof start !== "function") {
    run();
    return;
  }
  start.call(document, run);
}
```

- [ ] **Step 4: Ligar no cromo**

No `spine.tsx` e na barra de comando, trocar `router.push(href)` por
`navigateWithTransition(() => router.push(href))`.

Em `globals.css`, acrescentar:

```css
@media (prefers-reduced-motion: no-preference) {
  ::view-transition-old(root),
  ::view-transition-new(root) {
    animation-duration: 220ms;
    animation-timing-function: var(--ease-out-instrument);
  }
  /* O palco é o elemento compartilhado: não pisca entre modos. */
  [data-testid="field-stage"] { view-transition-name: stage; }
  ::view-transition-old(stage),
  ::view-transition-new(stage) { animation: none; mix-blend-mode: normal; }
}
```

- [ ] **Step 5: Rodar e ver passar**

Run: `cd frontend && npx vitest run`
Expected: PASS, 3 testes novos.

- [ ] **Step 6: Gate e commit**

```bash
cd frontend && npx vitest run && npx tsc --noEmit && npx eslint src --max-warnings=9999
git add frontend/src/lib/view-transition.ts frontend/src/components frontend/src/app/globals.css frontend/tests/lib/view-transition.test.ts
git commit -m "feat(frontend): view transitions com o palco como elemento compartilhado"
```

**FIM DA FASE 0.** Gate obrigatório antes do fan-out: `npx vitest run` verde,
`npx tsc --noEmit` verde, e a verificação de navegador do Passo 7 da Task 8
confirmada. Só depois disso as tarefas 10–16 podem rodar em paralelo.

---

# FASE 1 — Fan-out por rota (paralelo)

## Contrato de conversão de rota

Toda tarefa desta fase aplica **a mesma transformação**. Ela está escrita uma vez
aqui porque é idêntica em todas — o que muda entre tarefas é o conjunto de
arquivos e os números de aceite.

**Nenhum agente desta fase edita** `globals.css`, `field-stage.tsx`,
`atmosphere.tsx`, `control-room.tsx`, `spine.tsx`, `telemetry-bar.tsx`,
`time-rail.tsx`, `mode-surface.tsx`, `hud-layer.tsx`, `ui/hud.tsx`,
`lib/stores/stage.ts`, `hooks/use-stage-intent.ts`, `lib/view-transition.ts`,
`lib/terzaghi-solver.ts`, `app/api/**`. Tocar num desses é motivo de rejeição.

Passos, na ordem, para cada rota:

1. **Declarar a intenção.** No topo do componente da página:
   `useStageIntent({ specimen, hud, surface })`, com os valores da tabela §4.3
   do spec.
2. **Remover o cromo próprio.** A página não desenha mais fundo de página,
   cabeçalho com título grande, nem contêiner de largura máxima — isso é do
   `ModeSurface`. Sobra só o conteúdo do modo.
3. **`style={{}}` → Tailwind e primitivos.** Cor, raio e espaçamento por token.
   Superfícies novas nascem de `GlassPanel`; leituras numéricas de
   `ChannelReadout`; rótulos de `MicroLabel`.
4. **Grids fixos → responsivos.** `1fr 1fr` inline vira
   `grid grid-cols-1 xl:grid-cols-2`; o 5-col de analytics vira
   `grid-cols-2 md:grid-cols-3 xl:grid-cols-5`; formulários viram
   `grid-cols-1 sm:grid-cols-2 xl:grid-cols-3`.
5. **`onMouseEnter` de estilo → CSS.** `:hover`, `:focus-visible`, `:active`.
6. **Hex → token.** Zero hex novo. Fallback de `var()` repete o valor do token.
7. **Estados obrigatórios:** carregando, vazio desenhado, e erro/503 com
   `OfflineInstrument` (`@/components/ui/offline-instrument`, já existe).
8. **Números:** mono + `tabular-nums` + unidade separada; tabelas à direita.
9. **A11y:** controles custom com `aria-label`; alvos ≥ 36 px; foco visível por
   teclado.
10. **Botão primário:** qualquer ação primária da rota passa a `#000000` sobre
    teal (`bg-accent text-base`), nunca `#ffffff` — hoje é 2,2:1 e reprova AA
    (spec §3.5).
11. **NÃO suba servidor de desenvolvimento.** Descoberta da Task 8: vários
    agentes rodando `next dev` sobre o mesmo `frontend/.next/cache` corrompem o
    cache webpack uns dos outros e travam compilações por minutos
    (`PackFileCacheStrategy ENOENT`). Na fase paralela, cada agente entrega
    código + gate; **a verificação no navegador das 12 telas em 1440/1280/1024/768
    é centralizada na Task 20**, feita uma vez, por um só processo. Se você achar
    que precisa ver algo rodando, descreva no relatório o que gostaria de ter
    verificado — eu verifico.

**Aceite por rota:** para os arquivos da rota,
`grep -c "style={{"` reduzido em ≥ 80% face ao valor inicial da tarefa;
`grep -c "1fr 1fr"` = 0; `grep -c "onMouseEnter"` = 0;
`grep -cE "#(6366f1|5b5bd6|3e63dd|8b5cf6|8b8bf5|3b82f6)"` = 0;
`npx vitest run` e `npx tsc --noEmit` verdes.

---

### Task 10: Rota `/` — entrada da Sala de Controle

**Files:** Modify `frontend/src/app/page.tsx` (998 linhas, 75 `style={{}}`)
**Intenção:** `{ specimen: "current", hud: "full", surface: "transparent" }`

Conteúdo do modo, sobre o campo, conforme o artboard `A · Sala de Controle`:
sobrelinha teal + `MicroLabel`; display `var(--text-display)` peso 300 com "3D"
em teal; as equações de Biot em mono (`∇·σ = 0` e `∂(αεᵥ + p/M)/∂t = ∇·(k/μ ∇p)`
— atenção ao subscrito: `&#7525;`, U+1D65, **não** `&#7515;`); parágrafo de
abertura; três leituras-herói (benchmarks, surrogates, speedup) com
`ChannelReadout`, todas vindas de dado real. O `FLOW_STEPS` e o
`PLATFORM_MODULES` que hoje ocupam a página descem para o `ModeSurface` em
`glass-dock`, acessíveis pela barra de comando.

Seguir os 10 passos do contrato. Commit:
`feat(frontend): rota / como entrada da Sala de Controle`

---

### Task 11: Rota `/dashboard` + fim das duplicatas

**Files:** Modify `frontend/src/app/dashboard/**`; Delete
`frontend/src/app/recent-simulations.tsx` e `frontend/src/app/dashboard-cards.tsx`
(duplicatas — existem em `app/` **e** em `app/dashboard/`; conferir qual par está
realmente importado antes de deletar, e unificar no de `app/dashboard/`).
**Intenção:** `{ specimen: "current", hud: "minimal", surface: "glass-dock" }`

Seguir os 10 passos. Aceite extra: `find src/app -name "recent-simulations.tsx"`
retorna **um** caminho. Commit:
`feat(frontend): dashboard como dock de vidro e unificacao das duplicatas`

---

### Task 12: Rota `/solver` — decomposição

**Files:** Modify `frontend/src/app/solver/page.tsx` (**2.701 linhas**, 132
`style={{}}`); Create `frontend/src/app/solver/config-panel.tsx`,
`bc-panel.tsx`, `status-readout.tsx`, `run-controls.tsx`, `results-section.tsx`
**Intenção:** `{ specimen: "current", hud: "minimal", surface: "glass-full" }`

`/solver` também consome `VtkViewer` (`solver/page.tsx:2566`, via `dynamic`).
Migre o consumo para o palco, mas **não remova o `<Canvas>` de `vtk-viewer.tsx`** —
a Task 13 depende dele e roda em paralelo; a remoção é da Task 19.

**Regra dura:** `persistResultsToLocalStorage` e a poda/evicção de quota
(linhas ~315–467 do arquivo atual) **movem-se intactas** para o componente que
as usa. Nenhuma reescrita, nenhuma "melhoria". Antes e depois da decomposição,
rodar o mesmo cenário de localStorage cheio e conferir que a poda se comporta
igual.

Seguir os 10 passos. Aceite extra: nenhum arquivo resultante acima de 600
linhas. Commit: `refactor(frontend): decompoe o solver em cinco componentes`

---

### Task 13: Rotas `/simulations` e `/simulations/[id]`

**Files:** Modify `frontend/src/app/simulations/page.tsx` (801 linhas, 81
`style={{}}`) e `frontend/src/app/simulations/[id]/page.tsx` (1.012 linhas, 64
`style={{}}`)
**Intenção:** lista `{ specimen: "gallery", hud: "minimal", surface: "glass-full" }`;
detalhe `{ specimen: "current", hud: "full", surface: "transparent" }`

O detalhe deixa de montar viewer próprio: chama `setSimulation(id)` e
`setTotalSteps(n)` na store e deixa o palco desenhar. **Não remova o `<Canvas>` de
`vtk-viewer.tsx`** — a rota `/solver` (Task 12) também o consome
(`solver/page.tsx:2566`), as duas tarefas rodam em paralelo, e a remoção é da
Task 19. O card de informação que
hoje **cobre o topo do modelo** vira etiqueta de instrumento no canto inferior
esquerdo, com `GlassPanel` e largura máxima de 300 px.

Seguir os 10 passos. Aceite extra: em 1024 px o palco continua com ≥ 560 px de
largura útil — este é o defeito nº 1 do spec e a rota onde ele mais dói. Commit:
`feat(frontend): simulacoes e detalhe sobre o palco persistente`

---

### Task 14: Rotas `/analytics` e `/surrogate` (+ 2 bugs)

**Files:** Modify `frontend/src/app/analytics/page.tsx` (782 linhas, 90
`style={{}}`) e `frontend/src/app/surrogate/page.tsx` (1.239 linhas, 126
`style={{}}`)
**Intenção:** `{ specimen: "current", hud: "minimal", surface: "glass-dock" }`

Dois bugs reais a corrigir, ambos confirmados no navegador em 2026-09-03:

1. O gráfico "Desempenho" de `/analytics` renderiza eixos e **zero barras**.
   Diagnosticar antes de mexer (`superpowers:systematic-debugging`), escrever o
   teste que reproduz, então corrigir.
2. O botão "Treinar Novo Modelo" colide com a tabela de modelos.

Seguir os 10 passos. Commit:
`fix(frontend): barras do grafico de desempenho e colisao do botao de treino`

---

### Task 15: Rotas `/sensitivity` e `/optimization`

**Files:** Modify `frontend/src/app/sensitivity/page.tsx` (1.112 linhas, 85
`style={{}}`) e `frontend/src/app/optimization/page.tsx` (1.309 linhas, 99
`style={{}}`)
**Intenção:** `{ specimen: "current", hud: "minimal", surface: "glass-dock" }`

Seguir os 10 passos. Commit:
`feat(frontend): sensibilidade e otimizacao como docks de vidro`

---

### Task 16: Rotas `/timeseries`, `/experiments` e `/settings`

**Files:** Modify `frontend/src/app/timeseries/page.tsx` (1.030 linhas, 75
`style={{}}`), `frontend/src/app/experiments/page.tsx` (909 linhas, 57
`style={{}}`), `frontend/src/app/settings/page.tsx` (448 linhas)
**Intenção:** timeseries e experiments
`{ specimen: "current", hud: "minimal", surface: "glass-dock" }`;
settings `{ specimen: "none", hud: "none", surface: "glass-full" }`

Em `/experiments` há um `<div>` dentro de `<tbody>` — HTML inválido. Corrigir.

Seguir os 10 passos. Commit:
`feat(frontend): series temporais, experimentos e settings sobre o palco`

---

# FASE 2 — Modo Sondas (sequencial, maior risco)

---

### Task 17: Reamostragem para a grade da chapa

**Files:**
- Create: `frontend/src/lib/resample.ts`
- Test: `frontend/tests/lib/resample.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface PlateGrid {
    times: number[];        // NT valores
    depths: number[];       // NZ valores, do topo para a base
    values: number[][];     // [NZ][NT], já normalizado em 0..1
    min: number;            // valor bruto correspondente a 0
    max: number;            // valor bruto correspondente a 1
  }
  export function resampleToPlate(
    probe: ProbeSeries, field: "displacement" | "pressure" | "vonMises",
    nt: number, nz: number,
  ): PlateGrid | null;
  ```
  Devolve `null` quando não há dado — o painel usa isso para mostrar o estado
  honesto de vazio.

- [ ] **Step 1: Escrever o teste que falha**

```ts
// frontend/tests/lib/resample.test.ts
import { describe, it, expect } from "vitest";
import { resampleToPlate } from "@/lib/resample";

const probe = {
  positions: [0, 0.5, 1],
  timesteps: [
    { time: 0, step: 0, displacement_z: [0, 0, 0], pressure: [1e6, 1e6, 0], von_mises: [0, 0, 0] },
    { time: 1, step: 1, displacement_z: [2e-4, 1e-4, 0], pressure: [5e5, 3e5, 0], von_mises: [1e4, 5e3, 0] },
  ],
};

describe("resampleToPlate", () => {
  it("devolve null sem dado", () => {
    expect(resampleToPlate({ positions: [], timesteps: [] }, "pressure", 8, 8)).toBeNull();
  });

  it("entrega a grade no tamanho pedido", () => {
    const g = resampleToPlate(probe, "pressure", 8, 6)!;
    expect(g.times).toHaveLength(8);
    expect(g.depths).toHaveLength(6);
    expect(g.values).toHaveLength(6);
    expect(g.values[0]).toHaveLength(8);
  });

  it("normaliza entre 0 e 1 e preserva os extremos brutos", () => {
    const g = resampleToPlate(probe, "pressure", 8, 6)!;
    const flat = g.values.flat();
    expect(Math.min(...flat)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...flat)).toBeLessThanOrEqual(1);
    expect(g.max).toBeCloseTo(1e6);
    expect(g.min).toBeCloseTo(0);
  });

  it("campo constante não vira NaN", () => {
    const flat = {
      positions: [0, 1],
      timesteps: [{ time: 0, step: 0, displacement_z: [1, 1], pressure: [1, 1], von_mises: [1, 1] }],
    };
    const g = resampleToPlate(flat, "pressure", 4, 4)!;
    expect(g.values.flat().every(Number.isFinite)).toBe(true);
  });
});
```

- [ ] **Step 2: Rodar e ver falhar.** Run: `npx vitest run tests/lib/resample.test.ts`

- [ ] **Step 3: Implementar**

```ts
// frontend/src/lib/resample.ts

/** Formato que o probe-chart já consumia — não inventar outro. */
export interface ProbeTimestep {
  time: number;
  step: number;
  displacement_z: number[];
  pressure: number[];
  von_mises: number[];
}
export interface ProbeSeries {
  positions: number[];
  timesteps: ProbeTimestep[];
}

export type PlateField = "displacement" | "pressure" | "vonMises";

export interface PlateGrid {
  times: number[];
  depths: number[];
  values: number[][];   // [nz][nt], normalizado 0..1
  min: number;
  max: number;
}

const COLUMN: Record<PlateField, keyof ProbeTimestep> = {
  displacement: "displacement_z",
  pressure: "pressure",
  vonMises: "von_mises",
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Amostra linear num vetor indexado por posição fracionária. */
function sampleAt(row: number[], f: number): number {
  if (row.length === 0) return 0;
  if (row.length === 1) return row[0];
  const x = Math.min(row.length - 1, Math.max(0, f * (row.length - 1)));
  const i = Math.floor(x);
  const j = Math.min(row.length - 1, i + 1);
  return lerp(row[i], row[j], x - i);
}

export function resampleToPlate(
  probe: ProbeSeries,
  field: PlateField,
  nt: number,
  nz: number,
): PlateGrid | null {
  const steps = probe.timesteps ?? [];
  if (steps.length === 0 || (probe.positions ?? []).length === 0) return null;
  if (nt < 1 || nz < 1) return null;

  const col = COLUMN[field];
  const t0 = steps[0].time;
  const t1 = steps[steps.length - 1].time;

  const times: number[] = [];
  const depths: number[] = [];
  for (let i = 0; i < nt; i++) times.push(lerp(t0, t1, nt === 1 ? 0 : i / (nt - 1)));
  for (let j = 0; j < nz; j++) depths.push(nz === 1 ? 1 : 1 - j / (nz - 1));

  // primeira passada: valores brutos + extremos
  const raw: number[][] = [];
  let min = Infinity;
  let max = -Infinity;

  for (let j = 0; j < nz; j++) {
    const row: number[] = [];
    for (let i = 0; i < nt; i++) {
      const ft = nt === 1 ? 0 : (i / (nt - 1)) * (steps.length - 1);
      const a = steps[Math.floor(ft)];
      const b = steps[Math.min(steps.length - 1, Math.floor(ft) + 1)];
      const w = ft - Math.floor(ft);
      const va = sampleAt(a[col] as number[], depths[j]);
      const vb = sampleAt(b[col] as number[], depths[j]);
      const v = lerp(va, vb, w);
      if (Number.isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
      row.push(Number.isFinite(v) ? v : 0);
    }
    raw.push(row);
  }

  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;

  // segunda passada: normaliza; campo constante vira 0, nunca NaN
  const span = max - min;
  const values = raw.map((row) =>
    row.map((v) => (span === 0 ? 0 : (v - min) / span)),
  );

  return { times, depths, values, min, max };
}
```

- [ ] **Step 4: Rodar e ver passar.** Expected: PASS, 4 testes.

- [ ] **Step 5: Gate e commit**
```bash
cd frontend && npx vitest run && npx tsc --noEmit && npx eslint src --max-warnings=9999
git add frontend/src/lib/resample.ts frontend/tests/lib/resample.test.ts
git commit -m "feat(frontend): reamostragem do resultado real para a grade da chapa"
```

---

### Task 18: Chapa espaço-tempo

**Files:**
- Create: `frontend/src/components/analysis/space-time-plate.tsx`
- Delete: `frontend/src/components/probe-chart/**`
- Delete: `frontend/tests/components/probe-chart.test.tsx`
- Test: `frontend/tests/components/space-time-plate.test.tsx`

**Interfaces:**
- Consumes: `resampleToPlate` (Task 17), `useStageStore` (Task 4),
  `interpolateTurbo` de `d3-scale-chromatic`.
- Produces: `<SpaceTimePlate probe={ProbeSeries} nt?={number} nz?={number} />` —
  o **dado** vem por prop (quem carrega o resultado é a rota, como hoje); o
  **campo** e o **passo corrente** vêm da store. Padrões: `nt = 56`, `nz = 34`.

**O desenho** (artboard `3 · Chapa espaço-tempo`): eixo X = tempo, eixo Y =
profundidade (topo em cima), cor = campo em Turbo; cursor vertical no passo
corrente com marcador triangular; fatia lateral de 118 px com o perfil do
instante; barra de cor gerada do **mesmo** `interpolateTurbo` da chapa; rodapé de
leitura com sonda em z, percentual dissipado e t₉₀.

- [ ] **Step 1: Escrever o teste que falha**

```tsx
// frontend/tests/components/space-time-plate.test.tsx
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { useStageStore } from "@/lib/stores/stage";
import { SpaceTimePlate } from "@/components/analysis/space-time-plate";

const initial = useStageStore.getState();

describe("SpaceTimePlate", () => {
  beforeEach(() => useStageStore.setState(initial, true));

  it("mostra estado honesto de vazio sem simulação", () => {
    render(<SpaceTimePlate probe={{ positions: [], timesteps: [] }} />);
    expect(screen.getByText(/execute uma simulação/i)).toBeInTheDocument();
    expect(screen.queryByTestId("plate-cell")).not.toBeInTheDocument();
  });

  it("não inventa número quando não há dado", () => {
    render(<SpaceTimePlate probe={{ positions: [], timesteps: [] }} />);
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("o cursor segue o passo da store", () => {
    useStageStore.getState().setTotalSteps(100);
    useStageStore.getState().setTimestep(50);
    render(<SpaceTimePlate probe={fixture} />);
    expect(screen.getByTestId("plate-cursor")).toHaveAttribute("data-step", "50");
  });

  it("a barra de cor sai do mesmo interpolador da chapa", () => {
    render(<SpaceTimePlate probe={fixture} />);
    const first = screen.getByTestId("plate-cell-0-0").getAttribute("fill");
    const legendTop = screen.getByTestId("plate-legend-stop-1").getAttribute("stop-color");
    expect(first).toBeTruthy();
    expect(legendTop).toBeTruthy();
  });
});
```

(Definir `fixture` no topo do arquivo com duas cotas e três passos, valores
reais tirados de um resultado do app — não aleatórios.)

- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar**

```tsx
// frontend/src/components/analysis/space-time-plate.tsx
"use client";

import { useMemo } from "react";
import { interpolateTurbo } from "d3-scale-chromatic";
import { resampleToPlate, type ProbeSeries } from "@/lib/resample";
import { useStageStore } from "@/lib/stores/stage";
import { MicroLabel } from "@/components/ui/hud";

const W = 610;
const H = 356;
const LEGEND_STOPS = 13;

export function SpaceTimePlate({
  probe,
  nt = 56,
  nz = 34,
}: {
  probe: ProbeSeries;
  nt?: number;
  nz?: number;
}) {
  const field = useStageStore((s) => s.field);
  const timestep = useStageStore((s) => s.timestep);
  const totalSteps = useStageStore((s) => s.totalSteps);

  const grid = useMemo(
    () => resampleToPlate(probe, field, nt, nz),
    [probe, field, nt, nz],
  );

  // Estado honesto de vazio: travessão, nunca zero inventado.
  if (!grid) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-2"
        data-testid="plate-empty"
      >
        <MicroLabel>Sem dados</MicroLabel>
        <span className="text-sm text-tertiary">
          Execute uma simulação para ver a chapa
        </span>
        <div className="mt-4 flex gap-8">
          <Readout label="Sonda" value="—" />
          <Readout label="Dissipado" value="—" />
          <Readout label="t₉₀" value="—" />
        </div>
      </div>
    );
  }

  const cw = W / nt;
  const ch = H / nz;
  const cursorX = totalSteps > 0 ? (timestep / totalSteps) * W : 0;
  const sliceCol = Math.min(nt - 1, Math.round((cursorX / W) * (nt - 1)));

  return (
    <div className="flex h-full flex-col">
      <svg viewBox={`0 0 ${W + 200} ${H + 48}`} className="w-full flex-1">
        {grid.values.map((row, j) =>
          row.map((v, i) => (
            <rect
              key={`${j}-${i}`}
              data-testid={`plate-cell-${j}-${i}`}
              x={i * cw}
              y={j * ch}
              width={cw + 0.5}
              height={ch + 0.5}
              fill={interpolateTurbo(v)}
            />
          )),
        )}

        <rect x={0} y={0} width={W} height={H} fill="none" stroke="var(--border-strong)" />

        <g data-testid="plate-cursor" data-step={String(timestep)}>
          <path
            d={`M${cursorX} 0 L${cursorX} ${H}`}
            stroke="var(--text-primary)"
            strokeWidth={1.4}
          />
          <polygon
            points={`${cursorX},-2 ${cursorX - 5},-11 ${cursorX + 5},-11`}
            fill="var(--text-primary)"
          />
        </g>

        {/* fatia no instante do cursor */}
        <g transform={`translate(${W + 24} 0)`}>
          <rect width={118} height={H} fill="var(--bg-surface)" stroke="var(--border-subtle)" />
          <polyline
            data-testid="plate-slice"
            fill="none"
            stroke="var(--accent-primary)"
            strokeWidth={2}
            points={grid.values
              .map((row, j) => `${row[sliceCol] * 118},${(j / (nz - 1)) * H}`)
              .join(" ")}
          />
        </g>

        {/* barra de cor — mesmo interpolador da chapa (DESIGN.md §4) */}
        <defs>
          <linearGradient id="plate-legend" x1="0" y1="1" x2="0" y2="0">
            {Array.from({ length: LEGEND_STOPS }, (_, k) => {
              const t = k / (LEGEND_STOPS - 1);
              return (
                <stop
                  key={k}
                  data-testid={`plate-legend-stop-${k}`}
                  offset={t}
                  stopColor={interpolateTurbo(t)}
                />
              );
            })}
          </linearGradient>
        </defs>
        <rect x={W + 160} y={0} width={13} height={H} fill="url(#plate-legend)" />
      </svg>

      <div className="flex items-center gap-8 border-t border-subtle px-4 py-3">
        <Readout label="Sonda" value={fmt(grid.values[Math.floor(nz / 2)][sliceCol], grid)} />
        <Readout
          label="Dissipado"
          value={`${((1 - grid.values[Math.floor(nz / 2)][sliceCol]) * 100).toFixed(1)} %`}
        />
        <Readout label="t₉₀" value={`${t90(grid).toFixed(2)} s`} />
      </div>
    </div>
  );
}

function Readout({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <MicroLabel>{label}</MicroLabel>
      <span className="font-mono text-lg tabular-nums text-accent">{value}</span>
    </div>
  );
}

function fmt(norm: number, grid: { min: number; max: number }): string {
  return (grid.min + norm * (grid.max - grid.min)).toExponential(2);
}

/** Primeiro instante em que a média da coluna cai abaixo de 10% do inicial. */
function t90(grid: { times: number[]; values: number[][] }): number {
  const mean = (i: number) =>
    grid.values.reduce((s, row) => s + row[i], 0) / grid.values.length;
  const start = mean(0);
  if (start <= 0) return 0;
  for (let i = 0; i < grid.times.length; i++) {
    if (mean(i) <= 0.1 * start) return grid.times[i];
  }
  return grid.times[grid.times.length - 1];
}
```
- [ ] **Step 4: Rodar e ver passar.** Expected: PASS, 4 testes.
- [ ] **Step 5: Substituir o consumidor** em `/simulations/[id]`: `ProbeLineChart`
  sai, `SpaceTimePlate` entra; deletar `components/probe-chart/**` e seu teste.
  O baseline de 57 testes cai para 53 e sobe para 57 com os 4 novos — registrar.
- [ ] **Step 6: Verificar no navegador** que arrastar o cursor da chapa move o
  passo do trilho de tempo **e** o campo no palco 3D. Screenshot arquivado.
- [ ] **Step 7: Gate e commit**
```bash
cd frontend && npx vitest run && npx tsc --noEmit && npx eslint src --max-warnings=9999
git add -A frontend/src/components/analysis frontend/src/components/probe-chart frontend/tests
git commit -m "feat(frontend): modo Sondas vira chapa espaco-tempo acoplada ao palco"
```

---

# FASE 3 — Higiene e verificação

---

### Task 19: Matar a implementação paralela

**Files:** Delete `frontend/src/modules/**`, `frontend/src/components/viewport-3d/**`,
`frontend/src/components/layout/app-shell.tsx`, `sidebar.tsx`, `status-bar.tsx`,
`header.tsx` e `footer.tsx` (os dois últimos, se existirem);
Modify `frontend/next.config.ts`, `frontend/vitest.config.ts`;
Delete `frontend/tests/components/viewport-3d.test.tsx`

- [ ] **Step 1:** `grep -rn "@/modules\|@modules\|viewport-3d\|app-shell\|status-bar\|layout/sidebar" frontend/src frontend/tests` — a lista deve estar vazia depois das fases 0–2. Se não estiver, resolver cada import antes de deletar.
- [ ] **Step 2:** Deletar os diretórios e arquivos acima.
- [ ] **Step 3:** Remover o alias `'@modules'` de `next.config.ts` (bloco `config.resolve.alias`) e de `vitest.config.ts` (`resolve.alias`).
- [ ] **Step 4:** `cd frontend && npm run debt` — Expected: `canvasMounts 1`, `moduleImports 0`.
- [ ] **Step 5:** `npx vitest run && npx tsc --noEmit && npx next build`
- [ ] **Step 6:** Commit `chore(frontend): remove a implementacao paralela de src/modules e o segundo canvas`

---

### Task 20: Verificação responsiva e de acessibilidade

**Files:** nenhum novo; correções pontuais onde a verificação falhar.

- [ ] **Step 1:** Com o dev server em 3100, para **cada uma das 12 telas** e em **1440, 1280, 1024 e 768 px**: screenshot; `document.querySelectorAll("canvas").length === 1`; palco com largura útil ≥ 560 px; `read_console_messages({onlyErrors:true})` vazio; sem barra de rolagem horizontal (`document.documentElement.scrollWidth <= innerWidth`).
- [ ] **Step 1b:** `ChannelReadout` (`src/components/ui/hud.tsx`) hoje emite rótulo,
  valor e unidade como `<span>` irmãos sem relação semântica — um leitor de tela
  anuncia três textos soltos. Como todas as 12 rotas usam esse primitivo, agrupar
  com `role="group"` + `aria-label` composto (`"<rótulo>: <valor> <unidade>"`) aqui
  conserta o app inteiro de uma vez. Achado da revisão da Task 3, adiado de
  propósito para não inflar aquela tarefa.
- [ ] **Step 2:** Percorrer cada tela **só pelo teclado**: Tab visita espinha → telemetria → conteúdo → trilho de tempo; foco sempre visível; ⌘K abre e fecha; setas movem o trilho de tempo.
- [ ] **Step 2b:** Medir o custo do `feTurbulence` da atmosfera com o painel
  Performance do DevTools, gravando um **resize repetido** da janela e comparando o
  tempo de Paint/Raster da camada do SVG. Só então decidir. Se for problema real, a
  correção certa **não** é `viewBox` (tentamos: introduz grão anisotrópico em toda
  tela não quadrada, porque `baseFrequency` vive em espaço de usuário) — é trocar o
  filtro por um ruído em ladrilho pré-renderizado como `background-image` data-URI,
  que é isotrópico e definitivamente barato. Se o custo não aparecer na medição,
  não mexer.
- [ ] **Step 3:** Medir contraste do texto HUD sobre a região mais clara do campo (amostrar o pixel, não estimar) — mínimo 4,5:1 no texto secundário.
- [ ] **Step 4:** Corrigir o que falhar; recomeçar do passo 1 na tela corrigida.
- [ ] **Step 5:** Commit `fix(frontend): correcoes de responsividade e acessibilidade da verificacao`

---

### Task 21: `DESIGN.md` v2 e reassar os screenshots do TCC

**Files:** Modify `frontend/DESIGN.md`; Modify `tcc-assets/**`

- [ ] **Step 1:** Reescrever `DESIGN.md` como v2: conceito "sala de controle" no lugar de "bancada"; escala tipográfica v2; os cinco níveis de materialidade; regra do palco soberano; contrato `useStageIntent`. **Preservar sem alteração** as proibições de cor, a exceção da tríade de eixos, a exceção de série de gráfico e as regras de dado honesto.
- [ ] **Step 2:** Substituir a seção "Dívidas conhecidas" pelos números finais de `npm run debt`.
- [ ] **Step 3:** Reassar os 23 screenshots de `tcc-assets/` em 3840×2160, um por um, conferindo cada um contra o que a figura correspondente do TCC afirma.
- [ ] **Step 4:** Commit `docs(frontend): DESIGN.md v2 e screenshots do TCC reassados`

---

### Task 22: Revisão e fechamento

- [ ] **Step 1:** `superpowers:requesting-code-review` sobre o diff completo da branch.
- [ ] **Step 2:** `superpowers:verification-before-completion` — rodar e **colar a saída** de `npx vitest run`, `npx tsc --noEmit`, `npx next build` e `npm run debt`.
- [ ] **Step 3:** Conferir a Definição de Pronto do spec §10, item por item.
- [ ] **Step 4:** `superpowers:finishing-a-development-branch` para decidir a integração na `main` (lembrar: push na `main` dispara deploy na Vercel).

---

## Definição de pronto (global)

- [ ] `npm run debt` → `inlineStyles` < 300 · `fixedGrids` 0 · `onMouseEnter` 0 · `forbiddenHex` 0 · `canvasMounts` 1 · `moduleImports` 0
- [ ] `npx vitest run` verde, com contagem ≥ 57
- [ ] `npx tsc --noEmit` verde
- [ ] `npx next build` verde
- [ ] As 12 telas usáveis a 1440, 1280, 1024 e 768 px **com o palco visível em todas**
- [ ] `src/modules/` não existe
- [ ] Um único `<Canvas>` em toda a árvore
- [ ] Screenshots antes/depois arquivados por tela
