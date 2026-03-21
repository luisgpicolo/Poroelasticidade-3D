# Documentacao da API

## Visao Geral

A API do Poroelasticidade-3D e construida com **FastAPI** e oferece documentacao interativa gerada automaticamente a partir dos schemas Pydantic e das anotacoes de tipo.

## Documentacao Interativa

Quando o servidor esta em execucao, a documentacao completa da API esta disponivel em dois formatos:

### Swagger UI

```
http://localhost:8000/docs
```

Interface interativa baseada no Swagger UI. Permite:

- Visualizar todos os endpoints agrupados por dominio
- Testar endpoints diretamente no navegador
- Inspecionar schemas de request/response
- Autenticar via token JWT para endpoints protegidos

### ReDoc

```
http://localhost:8000/redoc
```

Documentacao em formato de referencia (somente leitura), ideal para:

- Consulta rapida de endpoints e schemas
- Compartilhamento com equipes externas
- Impressao e exportacao

## Esquema OpenAPI

O schema OpenAPI 3.1 em formato JSON esta disponivel em:

```
http://localhost:8000/openapi.json
```

Este schema pode ser usado para:

- Geracao automatica de clientes (TypeScript, Python, etc.) via `openapi-generator`
- Importacao no Postman ou Insomnia
- Validacao de contratos em pipelines de CI/CD

## Principais Grupos de Endpoints

| Grupo | Prefixo | Descricao |
|-------|---------|-----------|
| **Simulacoes** | `/api/v1/simulations` | CRUD de simulacoes, execucao, status |
| **Malhas** | `/api/v1/meshes` | Upload, listagem e download de malhas 3D |
| **Resultados** | `/api/v1/results` | Consulta de campos (deslocamento, pressao) |
| **Surrogates** | `/api/v1/surrogates` | Inferencia via modelos ML, status de treinamento |
| **Materiais** | `/api/v1/materials` | Biblioteca de propriedades de materiais |
| **Usuarios** | `/api/v1/users` | Registro, perfil, autenticacao |
| **Health** | `/api/v1/health` | Health check e readiness probe |

## Autenticacao

A API utiliza autenticacao via **JWT Bearer Token**. Para obter um token:

```bash
curl -X POST http://localhost:8000/api/v1/auth/token \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "username=usuario&password=senha"
```

Inclua o token no header de requisicoes subsequentes:

```bash
curl -H "Authorization: Bearer <token>" \
  http://localhost:8000/api/v1/simulations
```

## Versionamento

A API segue versionamento via prefixo de URL (`/api/v1/`). Versoes futuras (`/api/v2/`) manterao retrocompatibilidade por pelo menos um ciclo de release.

## Geracao de Cliente TypeScript

Para gerar o cliente TypeScript utilizado pelo frontend:

```bash
npx openapi-typescript http://localhost:8000/openapi.json -o src/api/schema.ts
```
