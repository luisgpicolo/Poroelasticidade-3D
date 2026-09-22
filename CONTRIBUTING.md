# Contribuindo

Obrigado pelo interesse em contribuir com o projeto Poroelasticidade 3D!

## Como Contribuir

1. Faca um fork do repositorio.
2. Crie uma branch para sua feature ou correcao: `git checkout -b minha-feature`.
3. Faca suas alteracoes e adicione testes quando aplicavel.
4. Garanta que o codigo passa nas verificacoes de qualidade: `make lint && make test`
   (`make lint` roda exatamente o que o CI roda: `ruff check .`, `mypy src`,
   `eslint src` e `tsc --noEmit`).
5. Commit suas alteracoes com mensagens claras e descritivas.
6. Abra um Pull Request descrevendo as mudancas realizadas.

## Padroes de Codigo

- **Python:** siga as regras do Ruff (configurado no projeto). Use type hints sempre que possivel.
- **TypeScript/React:** siga as regras do ESLint (`npx eslint src`). O projeto
  nao usa Prettier: nao ha `.prettierrc` nem prettier nas devDependencies, e o
  hook de pre-commit foi removido por reformatar com defaults de uma versao
  alpha que ninguem conseguia reproduzir localmente.
- **Interface:** todo texto visivel ao usuario em ingles (ver `frontend/DESIGN.md`).
- **Commits:** utilize mensagens curtas e objetivas em ingles (ex.: `fix: correct pressure boundary condition`).

## Configurando o Ambiente de Desenvolvimento

```bash
cp .env.example .env
make dev-core     # nucleo; use `make dev` para a stack completa (profile full)
```

Depois de cada `git pull`, reconstrua as imagens com `make rebuild` — elas nao
acompanham o working tree. Veja
[docs/development/docker-workflow.md](docs/development/docker-workflow.md).

Para rodar os hooks de pre-commit localmente:

```bash
pip install pre-commit
pre-commit install
```

## Reportando Problemas

Abra uma issue descrevendo o problema encontrado, incluindo passos para reproducao e o comportamento esperado.

## Codigo de Conduta

Seja respeitoso e colaborativo. Contribuicoes de todos sao bem-vindas independentemente de nivel de experiencia.
