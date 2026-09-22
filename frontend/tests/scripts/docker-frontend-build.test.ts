import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

/**
 * BE-S-10 — o Dockerfile do frontend não recebia as `NEXT_PUBLIC_*` como build
 * args, então as variáveis declaradas no `docker-compose.yml` não tinham
 * efeito nenhum no pacote do navegador: o Next as inlina em tempo de BUILD, e
 * o compose só as definia em `environment:` (tempo de execução). O arquivo
 * prometia uma configuração que a imagem não tinha.
 */

const frontend = path.resolve(__dirname, "../..");

/** CRLF de checkout no Windows não pode mudar o que este teste enxerga. */
const normalize = (text: string) => text.split("\r\n").join("\n");

const dockerfile = normalize(readFileSync(path.join(frontend, "Dockerfile"), "utf8"));
const compose = normalize(
  readFileSync(path.resolve(frontend, "../docker-compose.yml"), "utf8"),
);

/** Bloco do serviço `frontend:` até o próximo serviço no mesmo recuo. */
function frontendService(): string {
  const start = compose.indexOf("\n  frontend:\n");
  expect(start).toBeGreaterThan(-1);
  const rest = compose.slice(start + 1);
  const next = rest.search(/\n {2}[a-z][\w-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next);
}

/** O serviço sem as linhas de comentário: elas explicam decisões e citam
 *  nomes de variáveis que NÃO estão configuradas. */
const service = frontendService()
  .split("\n")
  .filter((line) => !line.trim().startsWith("#"))
  .join("\n");
const argsBlock = service.slice(service.indexOf("args:"), service.indexOf("ports:"));

/** Nomes NEXT_PUBLIC_* citados num trecho do compose. */
const publicVars = (text: string) =>
  [...text.matchAll(/(NEXT_PUBLIC_\w+):/g)].map((match) => match[1]);

describe("build do frontend em container", () => {
  it("toda NEXT_PUBLIC_* do serviço é passada como build arg, não só no ambiente", () => {
    expect(publicVars(argsBlock).length).toBeGreaterThan(0);
    // Nenhuma NEXT_PUBLIC_* solta em `environment:` — ali ela não faria nada.
    expect(publicVars(service.slice(service.indexOf("environment:")))).toEqual([]);
  });

  it("o estágio builder declara ARG+ENV para cada build arg do compose", () => {
    const builder = dockerfile.slice(
      dockerfile.indexOf("AS builder"),
      dockerfile.indexOf("AS runner"),
    );
    for (const name of publicVars(argsBlock)) {
      expect(builder).toMatch(new RegExp(`ARG ${name}`));
      expect(builder).toMatch(new RegExp(`${name}=\\$${name}`));
    }
  });

  it("BACKEND_URL continua sendo variável de execução do servidor Next", () => {
    expect(service).toMatch(/BACKEND_URL: http:\/\/backend:8000/);
  });

  it("o navegador não é apontado para o FastAPI: NEXT_PUBLIC_API_URL não é definida", () => {
    // Apontar o bundle direto para o FastAPI responde 422 em POST /simulations
    // (o schema Pydantic espera material.youngs_modulus / mesh / time) e ainda
    // exigiria CORS. Com a base vazia, o navegador fala com as rotas Next.
    expect(service).not.toMatch(/NEXT_PUBLIC_API_URL/);
  });

  it("existe .dockerignore e ele barra node_modules e a saída de build do host", () => {
    const ignorePath = path.join(frontend, ".dockerignore");
    expect(existsSync(ignorePath)).toBe(true);
    const ignore = normalize(readFileSync(ignorePath, "utf8"))
      .split("\n")
      .map((line) => line.trim());
    for (const entry of ["node_modules", ".next", ".env", ".git"]) {
      expect(ignore).toContain(entry);
    }
  });
});
