/**
 * A interface é 100% em inglês (CLAUDE.md). Os comentários do código podem ser
 * em português — eles não chegam à tela —, mas nenhum literal que o visitante
 * lê pode estar.
 *
 * A auditoria encontrou estes casos no site publicado: a paleta de comandos
 * ("Paleta de comandos", "Digite um comando ou busque…", "Alternar solver",
 * "Copiar rota do backend"), a estimativa de carga do solver ("278 horas"), o
 * log do solver ("[AVISO]", "progresso="), os rótulos de status ("Na fila",
 * "Cancelada", "Aviso", "Criada") e duas mensagens da rota de malha
 * ("Simulacao nao encontrada nesta instancia").
 *
 * Este teste varre o código-fonte inteiro em vez de checar um componente:
 * a regra vale para o que ainda não foi escrito.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "../../src");

/** Literais que só aparecem em texto de interface — nunca em comentário. */
const BANNED = [
  "Paleta de comandos",
  "Digite um comando",
  "Alternar solver",
  "Copiar rota do backend",
  "Na fila",
  "Cancelada",
  "Criada",
  // A forma EMITIDA da linha de log, não a que `status-readout` ainda
  // reconhece para classificar execuções antigas gravadas no navegador.
  "[AVISO] $",
  "progresso=",
  "Simulacao nao encontrada",
  "Simulacao sem geometria",
  " hora${",
  "horas`",
  // Rótulos do indicador de WebSocket (`components/connection-status.tsx`):
  // apareciam no cromo de qualquer rota com o palco conectado.
  '"Conectado"',
  '"Reconectando',
  '"Desconectado"',
];

/** O repositório do projeto responde 404 ao público: nada pode apontar para ele. */
const PRIVATE_REPO = "github.com/luisgpicolo/Poroelasticidade-3D";

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(entry)) out.push(path);
  }
  return out;
}

const FILES = sourceFiles(SRC);

describe("interface language", () => {
  it("has source files to scan", () => {
    expect(FILES.length).toBeGreaterThan(100);
  });

  it.each(BANNED)("never ships the Portuguese literal %s", (literal) => {
    const offenders = FILES.filter((file) => readFileSync(file, "utf8").includes(literal))
      .map((file) => file.slice(SRC.length + 1));
    expect(offenders).toEqual([]);
  });

  it("links to no page that answers 404", () => {
    const offenders = FILES.filter((file) => readFileSync(file, "utf8").includes(PRIVATE_REPO))
      .map((file) => file.slice(SRC.length + 1));
    expect(offenders).toEqual([]);
  });
});
