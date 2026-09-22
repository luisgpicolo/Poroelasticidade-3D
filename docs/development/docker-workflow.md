# Fluxo de trabalho com Docker

Guia curto de operacao da stack local: o que subir, o que reconstruir e quando.

---

## Depois de `git pull` (ou troca de branch): reconstrua as imagens

As imagens do Compose **nao** acompanham o working tree. Elas sao construidas
uma vez e reaproveitadas ate que alguem peca explicitamente um rebuild; `docker
compose up -d` sozinho apenas recria containers a partir da imagem antiga.

Uma auditoria encontrou a stack local rodando imagens de dois meses atras:
a API aceitava o payload, mas ignorava `youngs_modulus`, `time_step`,
`boundary_conditions` e `mesh_divisions` (contratos antigos), e a UI servida
pelo container ainda estava em portugues. Nada no terminal indicava a deriva.

**Procedimento (30 s de digitacao, minutos de build):**

```bash
git pull
make rebuild          # docker compose build backend worker frontend
                      # + up -d --force-recreate backend worker frontend
```

`make dev`, `make dev-core`, `make dev-auth` e `make dev-tunnel` ja passam
`--build`, entao nao precisam do passo extra. `make build` reconstroi tudo,
inclusive os servicos opcionais.

**Como confirmar que o container roda o codigo do working tree:**

```bash
docker compose exec backend md5sum src/api/routers/simulations.py
md5sum backend/src/api/routers/simulations.py       # deve bater
docker images | grep poroelasticidade               # CreatedAt recente
```

---

## Perfis: o que sobe por padrao

`docker-compose.yml` agrupa os servicos opcionais em profiles. Sem `--profile`,
o Compose sobe somente `postgres`, `redis`, `minio`, `backend`, `worker` e
`frontend`.

| Profile | Servicos | Atalho |
| ------- | -------- | ------ |
| (nenhum) | postgres, redis, minio, backend, worker, frontend | `make dev-core` |
| `auth` | keycloak-db, keycloak | `make dev-auth` |
| `observability` | prometheus, grafana, loki, tempo, otel-collector, node-exporter, cadvisor | `docker compose --profile observability up -d` |
| `mlflow` | mlflow | `docker compose --profile mlflow up -d` |
| `pipeline` | dagster-postgres, dagster-webserver, dagster-daemon (+ mlflow) | `docker compose --profile pipeline up -d` |
| `dashboard` | streamlit | `docker compose --profile dashboard up -d` |
| `full` | todos os anteriores | `make dev` |
| `tunnel` | ngrok (exige `NGROK_AUTHTOKEN`) | `make dev-tunnel` |

Regra ao editar o compose: um servico **sem** profile nao pode declarar
`depends_on` de um servico **com** profile — o Compose recusa o projeto inteiro
com `service "X" depends on undefined service "Y"`. Foi por isso que o
`depends_on: otel-collector` saiu do `backend`.

Validacao rapida, sem subir nada:

```bash
docker compose -f docker-compose.yml -f docker-compose.core.yml config --services
docker compose --profile full config --services
```

---

## Testes do backend dentro do container

A imagem de runtime nao traz `pytest` nem `tests/` (de proposito: e a imagem
publicada). Para rodar a suite em container use o stage `test` do
`backend/Dockerfile`:

```bash
make test-backend-docker
# equivalente a:
docker build --target test -t backend-test ./backend
docker run --rm backend-test
```

O stage `test` fica **antes** do stage `runtime` no Dockerfile, de modo que
`docker build ./backend` (sem `--target`) continua produzindo a imagem enxuta de
producao.

---

## Docker nesta maquina: distro WSL `poro3d`

O Docker Desktop do Windows esta quebrado neste ambiente. O daemon roda dentro
da distro WSL chamada `poro3d`, e o repositorio (em `D:\Desktop\Poro3D`)
aparece la como `/mnt/d/Desktop/Poro3D`:

```bash
wsl -d poro3d -u root bash -c 'cd /mnt/d/Desktop/Poro3D && docker compose ps'
```

A distro precisa de um **processo ancora**. Sem nenhum processo vivo, o WSL
encerra a distro por inatividade e leva o `dockerd` junto — os containers somem
no meio de um build ou de uma simulacao. Deixe rodando, em um terminal
separado:

```bash
wsl -d poro3d -- sleep infinity
```

Cuidados nesta maquina:

- nao rode `docker system prune` (pode existir um container de geracao de
  dataset FEM rodando em background);
- builds leem o contexto atraves de `/mnt/d`, que e lento — `.dockerignore` em
  `backend/` e `frontend/` existe para manter o contexto na casa dos poucos MB.
