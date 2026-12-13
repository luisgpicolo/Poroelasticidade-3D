# Resultados de validação do solver FEM (Biot 3D)

Validação numérica do `BiotSolver` (FEniCSx/DOLFINx 0.9.0, Taylor-Hood P2-P1,
Euler implícito monolítico) contra as três soluções analíticas clássicas de
poroelasticidade. **Critério de aceitação: erro L2 relativo < 2%** — atingido
nos três benchmarks.

| Benchmark | Caso | Malha mais fina | Erro L2 | Resultado |
|---|---|---|---|---|
| Terzaghi | Consolidação 1D (coluna drenada na base) | nz=32 ([1,1,32] tet4) | 0,48% (agregado em Tv=0,05/0,1/0,3/0,7) | ✅ PASS |
| Mandel | Consolidação 2D com placas rígidas (efeito não monotônico) | [48,1,8], 15,7k DOFs | 0,39% (agregado em 5 tempos) | ✅ PASS |
| Cryer | Esfera 3D drenada sob pressão externa (efeito não monotônico) | h=R/8 (oitante gmsh), 8,5k DOFs | 0,98% (curva central) / 1,13% (perfis radiais) | ✅ PASS |

Material: Berea Sandstone (presets do repositório). O efeito Mandel-Cryer foi
capturado nos dois casos acoplados: pico analítico p_c/p0 = 1,122 no Cryer
(FEM: 1,134 em h=R/8, convergindo 1,178 → 1,151 → 1,134 com refinamento) e
1,034 no Mandel para o Berea (âncoras de literatura reproduzidas nos
self-tests: pico ~1,155 para ν≈0/ν_u≈0,5 no Mandel e ~1,575 vs ~1,58 de
Cryer 1963 no Cryer).

## Como reproduzir

Os benchmarks rodam dentro de um container com DOLFINx 0.9.0. Imagem de
bancada (adiciona matplotlib/gmsh/h5py à imagem oficial):

```bash
printf '%s\n' 'FROM dolfinx/dolfinx:v0.9.0' \
  'RUN pip install --no-cache-dir matplotlib gmsh h5py' > /tmp/Dockerfile.bench
docker build -t poro3d-bench -f /tmp/Dockerfile.bench /tmp
```

Na raiz do repositório (`$REPO`; nesta máquina, dentro da distro WSL
`poro3d`, o repositório fica em `/mnt/d/Desktop/Poro3D`):

```bash
# Terzaghi — estudo de convergência nz = 4, 8, 16, 32
docker run --rm -v $REPO:/repo -w /repo/backend poro3d-bench \
    python -m solver.benchmarks.run_terzaghi --full

# Mandel — malhas [16,1,4], [32,1,6], [48,1,8]
docker run --rm -v $REPO:/repo -w /repo poro3d-bench \
    python3 backend/solver/benchmarks/run_mandel.py --full

# Cryer — oitante de esfera gmsh, h = R/4, R/6, R/8
docker run --rm -v $REPO:/repo -w /repo poro3d-bench \
    python3 backend/solver/benchmarks/run_cryer.py --full
```

Cada runner aceita `--quick` (malha grossa, pré-validação) e devolve código de
saída 0 apenas se o critério de 2% for atendido na malha mais fina. Os
self-tests puramente analíticos (numpy, sem DOLFINx) rodam em qualquer
máquina:

```bash
python -m solver.benchmarks.run_terzaghi --self-test   # em backend/
python backend/solver/benchmarks/mandel_analytical.py
python backend/solver/benchmarks/cryer_analytical.py
```

## Reexecução de dez. 2026 (código corrigido, cinco repetições)

A pasta `reexecucao-2026-12/` guarda a repetição das três baterias sob o código
posterior à correção do sinal da carga (commit `8a9aa9e`), em que o runner de
Terzaghi não ajusta mais o sinal da pressão. São estes os números da Versão
Revisada do TCC de Engenharia de Software.

- `rep1/` a `rep5/`: `summary.json` e curvas de cada repetição;
- `estatisticas.json`: média, desvio padrão amostral e valores por malha;
- `sensibilidade_passo.json`: erro de Terzaghi com 100, 200 e 400 passos;
- `run.sh` e `passo.py`: programas executados no contêiner.

```bash
mkdir -p /tmp/bench && cp $REPO/resultados/reexecucao-2026-12/*.{sh,py} /tmp/bench
docker run --rm --cpus 2 -v $REPO:/repo:ro -v /tmp/bench:/out \
    poro3d-bench bash /out/run.sh
docker run --rm --cpus 2 -v $REPO:/repo:ro \
    -v /tmp/bench:/out -w /tmp poro3d-bench python3 /out/passo.py
```

## Estrutura das saídas

Cada caso (`terzaghi/`, `mandel/`, `cryer/`) contém:

- `summary.json` — parâmetros físicos, malhas, erros L2 por tempo e por
  malha, taxa de convergência ajustada, PASS/FAIL e tempos de parede;
- `curvas_*.json` / `curves_*.json` — arrays brutos (perfis FEM vs
  analítico, curvas de pressão central, assentamento, convergência);
- `*.png` — figuras em 300 dpi no padrão gráfico do TCC USP/Esalq (sem
  gridlines, sem molduras, eixos pretos 1,5 pt): perfis de pressão,
  `pico_mandel_cryer.png` (curva não monotônica FEM vs analítica),
  convergência de malha e assentamento (Terzaghi);
- `xdmf/` — malha e campos (deslocamento, pressão) do caso mais fino, para
  visualização no ParaView.

## Notas de discretização

- **Um run dedicado por alvo de tempo (Terzaghi)**: com dt compartilhado, o
  alvo Tv=0,05 cairia nos primeiros passos e o erro O(dt) do Euler implícito
  dominaria o erro espacial. Cada alvo roda de t=0 com passos uniformes
  próprios (100 por alvo no `--full`).
- **Estagiamento geométrico de dt (Mandel/Cryer)**: estágios encadeados com
  dt pequeno no transiente inicial (análise modal do erro de Euler implícito
  documentada nos runners).
- **Condição inicial não drenada**: imposta via `set_initial_conditions`
  (Mandel/Cryer). No Terzaghi ela é identicamente neutra na formulação
  monolítica — o estado anterior entra no RHS apenas por
  (1/M)·p_n + α·div(u_n), que é nulo tanto no estado zero quanto no estado
  não drenado consistente (verificado numericamente).
- O parâmetro η da equação transcendental de Cryer usado aqui é o físico
  (η = 6(ν_u−ν)/((1−ν)(1+ν_u)); 0,646 para Berea), validado por Skempton,
  por um solver de diferenças finitas independente e pelo pico publicado de
  Cryer (1963). A forma existente em `backend/tests/validation/` é o helper
  "unnormalized" do root finder, não o parâmetro físico.
