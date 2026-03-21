# Padroes de Codigo

## Python

### Formatacao e Linting

| Ferramenta | Funcao | Configuracao |
|-----------|--------|-------------|
| **Ruff** | Linter + Formatter | `pyproject.toml` secao `[tool.ruff]` |
| **mypy** | Type checking (modo strict) | `pyproject.toml` secao `[tool.mypy]` |

```bash
# Executar linting
make lint

# Corrigir automaticamente
make lint-fix

# Type checking
make typecheck
```

### Regras Ruff

```toml
[tool.ruff]
target-version = "py311"
line-length = 99

[tool.ruff.lint]
select = [
    "E",    # pycodestyle errors
    "W",    # pycodestyle warnings
    "F",    # pyflakes
    "I",    # isort
    "N",    # pep8-naming
    "UP",   # pyupgrade
    "ANN",  # flake8-annotations
    "B",    # flake8-bugbear
    "SIM",  # flake8-simplify
    "RUF",  # ruff-specific
]
```

### mypy Strict Mode

```toml
[tool.mypy]
python_version = "3.11"
strict = true
warn_return_any = true
warn_unused_configs = true
disallow_untyped_defs = true
disallow_any_generics = true
```

### Respeitar Fronteiras Hexagonais

As importacoes devem respeitar a direcao de dependencia da arquitetura hexagonal:

```python
# CORRETO: adapter importa do domain
from simulation.domain.ports.outbound import SolverPort
from simulation.domain.entities import Simulation

# INCORRETO: domain importa do adapter
from simulation.adapters.outbound.fenicsx import FEniCSxSolver  # PROIBIDO
```

Regra geral:
- `domain/` nao importa de `application/` nem de `adapters/`
- `application/` nao importa de `adapters/`
- `adapters/` pode importar de `domain/` e `application/`

### Convencoes Python

- Usar `dataclasses` ou `pydantic.BaseModel` para entidades e value objects
- Usar `Protocol` para definicao de portas (structural subtyping)
- Usar `async/await` para operacoes de I/O
- Docstrings no formato Google Style
- Nomes de variaveis e funcoes em ingles

```python
from dataclasses import dataclass
from typing import Protocol

@dataclass(frozen=True)
class Pressure:
    """Pore pressure value object."""
    value_pa: float

    def __post_init__(self) -> None:
        if self.value_pa < 0:
            raise ValueError("Pressure cannot be negative")

class SolverPort(Protocol):
    """Port for FEM solver execution."""

    async def solve(self, config: SimulationConfig) -> SimulationResult:
        """Execute a simulation with the given configuration."""
        ...
```

---

## TypeScript (Frontend)

### Ferramentas

| Ferramenta | Funcao |
|-----------|--------|
| **ESLint** | Linting com regras estritas |
| **Prettier** | Formatacao de codigo |
| **TypeScript** | Strict mode habilitado |

### tsconfig.json - Strict Mode

```json
{
  "compilerOptions": {
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "forceConsistentCasingInFileNames": true
  }
}
```

### Convencoes TypeScript

- Componentes React como funcoes com tipagem explicita de props
- Usar `interface` para props e tipos de API, `type` para unicos e intersecoes
- Hooks customizados prefixados com `use`
- Evitar `any` - usar `unknown` quando o tipo nao e conhecido

---

## Git

### Conventional Commits

Todas as mensagens de commit devem seguir o padrao [Conventional Commits](https://www.conventionalcommits.org/):

```
<tipo>[escopo opcional]: <descricao>

[corpo opcional]

[rodape(s) opcional(is)]
```

#### Tipos permitidos

| Tipo | Descricao |
|------|-----------|
| `feat` | Nova funcionalidade |
| `fix` | Correcao de bug |
| `docs` | Apenas documentacao |
| `style` | Formatacao, ponto-e-virgula, etc. (sem mudanca de logica) |
| `refactor` | Refatoracao sem mudar comportamento |
| `perf` | Melhoria de performance |
| `test` | Adicionar ou corrigir testes |
| `build` | Mudancas no sistema de build ou dependencias |
| `ci` | Mudancas em configuracao de CI/CD |
| `chore` | Outras mudancas que nao modificam src ou test |

#### Exemplos

```bash
feat(simulation): add Mandel problem boundary conditions
fix(solver): correct permeability tensor rotation for anisotropic materials
docs(api): update endpoint descriptions for simulation CRUD
test(validation): add Terzaghi 1D consolidation benchmark
refactor(mesh): extract mesh import logic into dedicated adapter
```

### Nomenclatura de Branches

```
<tipo>/<descricao-curta>
```

| Padrao | Exemplo |
|--------|---------|
| `feature/<descricao>` | `feature/fno-surrogate-training` |
| `fix/<descricao>` | `fix/pressure-boundary-condition` |
| `refactor/<descricao>` | `refactor/solver-port-interface` |
| `docs/<descricao>` | `docs/api-authentication-guide` |
| `test/<descricao>` | `test/mandel-validation` |

### Fluxo de Trabalho

1. Criar branch a partir de `main`
2. Desenvolver com commits atomicos seguindo Conventional Commits
3. Abrir Pull Request com descricao e checklist de testes
4. Passar CI (lint, typecheck, testes)
5. Code review por pelo menos 1 revisor
6. Squash merge para `main`

---

## Testes

### Piramide de Testes

```
        /\
       /  \        E2E Tests (poucos, lentos)
      /----\
     /      \      Integration Tests (moderados)
    /--------\
   /          \    Unit Tests (muitos, rapidos)
  /____________\
```

| Nivel | Quantidade | Velocidade | Dependencias Externas |
|-------|-----------|-----------|----------------------|
| **Unit** | Muitos (>80% cobertura) | < 1s por teste | Nenhuma (mocks/fakes) |
| **Integration** | Moderados | < 30s por teste | Testcontainers (DB, Redis) |
| **E2E** | Poucos (happy paths) | < 2min por teste | Stack completa via Docker |

### Nomeacao de Testes

```python
# Padrao: test_<metodo_ou_comportamento>_<cenario>_<resultado_esperado>
def test_solve_with_valid_config_returns_displacement_field() -> None: ...
def test_solve_with_negative_permeability_raises_validation_error() -> None: ...
```

Consulte a [Estrategia de Testes](testing-strategy.md) para mais detalhes.
