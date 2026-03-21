# Estrategia de Testes

## Visao Geral

A estrategia de testes do Poroelasticidade-3D segue a piramide de testes classica, com enfase especial em **testes de validacao numerica** que comparam resultados do solver contra solucoes analiticas conhecidas da poroelasticidade.

---

## 1. Testes Unitarios

### Objetivo

Testar a logica de dominio de forma isolada, sem dependencias externas (sem banco de dados, sem FEniCSx, sem rede).

### Escopo

- Entidades de dominio (`Simulation`, `Mesh`, `Material`, `BoundaryCondition`)
- Value objects (`Pressure`, `Displacement`, `Permeability`, `YoungModulus`)
- Servicos de dominio (`ValidationService`, regras de negocio)
- Use cases da camada de aplicacao (com portas de saida mockadas)

### Diretrizes

```python
# Exemplo: teste unitario de value object
def test_pressure_rejects_negative_value() -> None:
    with pytest.raises(ValueError, match="cannot be negative"):
        Pressure(value_pa=-100.0)

def test_pressure_converts_to_mpa() -> None:
    p = Pressure(value_pa=1_000_000.0)
    assert p.to_mpa() == pytest.approx(1.0)
```

```python
# Exemplo: teste unitario de use case com fake
class FakeSolverAdapter:
    """In-memory fake implementing SolverPort."""

    def __init__(self, result: SimulationResult) -> None:
        self._result = result
        self.call_count = 0

    async def solve(self, config: SimulationConfig) -> SimulationResult:
        self.call_count += 1
        return self._result

async def test_run_simulation_delegates_to_solver() -> None:
    expected = SimulationResult(...)
    fake_solver = FakeSolverAdapter(result=expected)
    use_case = RunSimulationUseCase(solver=fake_solver)

    result = await use_case.execute(config=valid_config())

    assert result == expected
    assert fake_solver.call_count == 1
```

### Ferramentas

- **pytest** com plugins: `pytest-asyncio`, `pytest-cov`
- **Fakes** (implementacoes in-memory) ao inves de mocks quando possivel
- **Hypothesis** para testes baseados em propriedades (ex: invariantes fisicas)

### Meta de Cobertura

- Camada de dominio: **> 90%**
- Camada de aplicacao: **> 80%**
- Cobertura global: **> 80%**

---

## 2. Testes de Integracao

### Objetivo

Verificar que os adaptadores de saida (PostgreSQL, MinIO, Redis, RabbitMQ) funcionam corretamente com suas dependencias reais.

### Escopo

- Adaptadores de banco de dados (repositorios PostgreSQL)
- Adaptadores de storage (MinIO)
- Adaptadores de mensageria (RabbitMQ)
- Adaptador FEniCSx (resolucao real de problemas simples)

### Abordagem: Testcontainers

```python
import pytest
from testcontainers.postgres import PostgresContainer

@pytest.fixture(scope="session")
def postgres_container():
    with PostgresContainer("postgres:16-alpine") as postgres:
        yield postgres

@pytest.fixture
def simulation_repo(postgres_container) -> PostgresSimulationRepository:
    engine = create_engine(postgres_container.get_connection_url())
    run_migrations(engine)
    return PostgresSimulationRepository(session_factory=sessionmaker(engine))

async def test_save_and_retrieve_simulation(simulation_repo) -> None:
    simulation = Simulation(
        name="Terzaghi 1D",
        mesh_id=uuid4(),
        material=Material(E=1e6, nu=0.3, k=1e-12, alpha=1.0),
    )

    await simulation_repo.save(simulation)
    retrieved = await simulation_repo.get_by_id(simulation.id)

    assert retrieved is not None
    assert retrieved.name == "Terzaghi 1D"
    assert retrieved.material.E == pytest.approx(1e6)
```

### Ferramentas

- **testcontainers-python**: PostgreSQL, Redis, RabbitMQ, MinIO
- **pytest** com `scope="session"` para reutilizar containers

---

## 3. Testes End-to-End (E2E)

### Objetivo

Verificar fluxos completos da API, do request HTTP ate o resultado final, com toda a stack em execucao.

### Escopo

- Fluxo completo de criacao e execucao de simulacao
- Upload de malha, execucao, download de resultados
- Autenticacao e autorizacao
- Inferencia via surrogate ML

### Abordagem

```python
@pytest.fixture(scope="session")
def api_client():
    """Client pointing to the full Docker Compose stack."""
    base_url = "http://localhost:8000"
    wait_for_healthy(base_url, timeout=60)
    return httpx.AsyncClient(base_url=base_url)

async def test_full_simulation_workflow(api_client, auth_token) -> None:
    headers = {"Authorization": f"Bearer {auth_token}"}

    # 1. Upload mesh
    with open("tests/fixtures/cube_tet.msh", "rb") as f:
        resp = await api_client.post(
            "/api/v1/meshes",
            files={"file": f},
            headers=headers,
        )
    assert resp.status_code == 201
    mesh_id = resp.json()["id"]

    # 2. Create simulation
    resp = await api_client.post(
        "/api/v1/simulations",
        json={
            "name": "E2E Test - Terzaghi",
            "mesh_id": mesh_id,
            "material": {"E": 1e6, "nu": 0.3, "k": 1e-12, "alpha": 1.0},
            "solver": "fenicsx",
        },
        headers=headers,
    )
    assert resp.status_code == 201
    sim_id = resp.json()["id"]

    # 3. Wait for completion
    await wait_for_simulation_complete(api_client, sim_id, headers, timeout=300)

    # 4. Download results
    resp = await api_client.get(
        f"/api/v1/results/{sim_id}/pressure",
        headers=headers,
    )
    assert resp.status_code == 200
    assert len(resp.json()["values"]) > 0
```

### Ferramentas

- **httpx** (async HTTP client)
- **Docker Compose** para stack completa
- **pytest-timeout** para limitar tempo de execucao

---

## 4. Validacao Contra Solucoes Analiticas

### Objetivo

Garantir que o solver FEM e os surrogates ML produzem resultados fisicamente corretos, comparando contra solucoes analiticas classicas da poroelasticidade.

### Problemas de Referencia

#### 4.1 Consolidacao de Terzaghi (1D)

- **Descricao**: Consolidacao unidimensional de uma coluna de solo sob carga subita
- **Solucao analitica**: Serie de Fourier para pressao e deslocamento
- **Parametros**: E=1 MPa, nu=0.25, k=1e-12 m^2, alpha=1.0
- **Criterio de aceitacao**: Erro L2 < 1% para t > 0.01*t_consolidacao

```python
def test_terzaghi_1d_pressure_convergence() -> None:
    """Compare FEM pressure against analytical Terzaghi solution."""
    result = run_terzaghi_simulation(mesh_size=0.01, dt=0.1, t_end=10.0)
    analytical = terzaghi_analytical_pressure(result.times, result.coordinates)

    l2_error = compute_l2_error(result.pressure, analytical)

    assert l2_error < 0.01, f"Terzaghi L2 error {l2_error:.4f} exceeds 1% threshold"
```

#### 4.2 Problema de Mandel

- **Descricao**: Consolidacao 2D de amostra retangular entre placas rigidas
- **Solucao analitica**: Efeito de Mandel-Cryer (aumento nao-monotonico de pressao)
- **Importancia**: Valida o acoplamento correto entre deformacao e fluxo
- **Criterio de aceitacao**: Captura do pico de pressao com erro < 2%

```python
def test_mandel_captures_non_monotonic_pressure() -> None:
    """Verify Mandel-Cryer effect: pressure must increase before decreasing."""
    result = run_mandel_simulation(nx=20, ny=20, dt=0.05, t_end=5.0)
    center_pressure = extract_center_pressure_history(result)

    # Pressure must increase initially (Mandel-Cryer effect)
    assert max(center_pressure[1:5]) > center_pressure[0], \
        "Mandel-Cryer effect not captured"

    # Compare against analytical
    analytical = mandel_analytical_pressure(result.times)
    peak_error = abs(max(center_pressure) - max(analytical)) / max(analytical)
    assert peak_error < 0.02
```

#### 4.3 Problema de Cryer (Esfera)

- **Descricao**: Consolidacao de uma esfera poroelastica sob pressao confinante
- **Solucao analitica**: Efeito Mandel-Cryer tridimensional
- **Importancia**: Unico benchmark verdadeiramente 3D
- **Criterio de aceitacao**: Erro L2 < 2% no campo de pressao

```python
def test_cryer_sphere_3d_consolidation() -> None:
    """3D Cryer sphere benchmark for full 3D validation."""
    result = run_cryer_simulation(mesh_refinement=2, dt=0.01, t_end=2.0)
    analytical = cryer_analytical_pressure(result.times, result.radial_coords)

    l2_error = compute_l2_error(result.pressure, analytical)

    assert l2_error < 0.02, f"Cryer L2 error {l2_error:.4f} exceeds 2% threshold"
```

### Validacao de Surrogates ML

Os modelos substitutos (FNO, PINNs) sao validados contra os mesmos benchmarks, porem com tolerancias mais relaxadas:

| Benchmark | Tolerancia FEM | Tolerancia Surrogate |
|-----------|---------------|---------------------|
| Terzaghi 1D | L2 < 1% | L2 < 5% |
| Mandel 2D | L2 < 2% | L2 < 8% |
| Cryer 3D | L2 < 2% | L2 < 10% |

---

## Execucao no CI/CD

```yaml
# Pipeline de testes
stages:
  - lint        # ruff, mypy, eslint     (~30s)
  - unit        # testes unitarios        (~1min)
  - integration # testcontainers          (~5min)
  - e2e         # stack completa          (~10min)
  - validation  # benchmarks numericos    (~30min, apenas em merge para main)
```

### Comandos

```bash
make test-unit          # Rapido, roda em cada push
make test-integration   # Roda em cada PR
make test-e2e           # Roda em cada PR
make test-validation    # Roda em merge para main (lento)
make test               # Todos os niveis
```
