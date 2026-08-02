# `video/` — vídeo de lançamento do Poro3D (LinkedIn)

Peça de 82,000 s, 30 fps, **sem áudio**, sobre fundo AMOLED puro, feita para anunciar
o projeto e os dois TCCs no LinkedIn. Todo número que aparece em tela vem de execução
real do repositório — a procedência está em `legenda_linkedin.md`, seção 4, e a regra
que a governa está em `roteiro.md`.

---

## 1. O que é cada arquivo

### Entregáveis (é o que se publica)

| Arquivo | O que é | Formato |
|---|---|---|
| `poro3d_linkedin_1x1.mp4` | **Peça principal.** Quadrado, com moldura: faixa de título, janela de mídia, legenda técnica e barra de progresso teal | 1080×1080 · 30 fps · 82,000 s · H.264 High@4.1 · yuv420p · CRF 18 · 5,01 MiB · sem áudio |
| `poro3d_master_16x9.mp4` | **Master paisagem.** Tela cheia, textos em *lower third*; as cartelas entram em pillarbox preto puro. Use no YouTube, no site ou como versão de arquivo | 1920×1080 · 30 fps · 82,000 s · H.264 High@4.1 · yuv420p · CRF 18 · 7,82 MiB · sem áudio |
| `poro3d_poster.png` | **Capa do post.** Quadro exato de 6,93 s do 1:1 — o clímax do gancho: `11,35 s ÷ 2,63 ms = 4 317 ×`, com `R² = 0,99999` e a fonte do dado no rodapé | 1080×1080 · RGB24 · 117 KiB |
| `legenda_linkedin.md` | Legenda principal, versão curta, os 3 comentários fixados e a **tabela de procedência** de todo número citado | — |
| `roteiro.md` | Contrato do filme: identidade visual, regra de honestidade, layout dos dois formatos e a shot list com os tempos exatos | — |

### Ativos intermediários (entram na montagem)

`assets/cards/` — 4 cartelas de marca (Pillow) · `assets/data/` — 11 gráficos
(matplotlib) · `assets/ui/` — 6 capturas de tela reais (Playwright/Chromium).
Todos em 30 fps, H.264, yuv420p, CRF 18; **1080×1080** exceto as capturas de UI, que
são **1920×1080** e recebem enquadramento na montagem.

### Geradores (`scripts/`, todos idempotentes)

| Script | Papel |
|---|---|
| `regerar.sh` | **Ponto de entrada.** Orquestra todas as etapas (ver §2) |
| `estilo_video.py` | Tema matplotlib do vídeo: paleta, tipografia, vírgula decimal, easing, escrita progressiva de curvas, `cromo(...)` com a tag da cena |
| `estilo_cartela.py` | Motor de cartela em Pillow: fontes variáveis, blocos de texto, formas em supersampling 3×, easing |
| `gerar_s1.py` `gerar_s2.py` `gerar_s7a.py` `gerar_s8.py` | Quadros das 4 cartelas (via `gerar_cartelas.py`) |
| `gerar_s4.py` `gerar_s5.py` `gerar_s6.py` | Quadros dos 11 gráficos |
| `gerar_capas_tcc.py/.sh` | Renderiza a página 1 real de `tcc/TCC_Engenharia_de_Software.pdf` e `tcc/TCC_Data_Science.pdf` e conta as páginas (PyMuPDF). **Os caminhos são literais**: renomear um PDF exige acertar este script |
| `baixar_fontes.sh` | Baixa Space Grotesk e JetBrains Mono (OFL) para fora do repositório |
| `ui_*.js` + `lib/capture.js` + `run.sh` | Capturas de UI com Playwright contra a stack local |
| `codificar_cartelas.sh` `codificar_data.sh` `encode_ui.sh` `encode_s3c.sh` | Sequência de PNG → MP4 |
| `montagem_texto.py` | Camadas de texto RGBA quadro a quadro (2460 por formato): moldura 1:1, *lower third* 16:9, wipe teal e fade final |
| `montar.sh` | Montagem: extrai os quadros do wipe, gera as camadas, concatena as trilhas, sobrepõe o texto, codifica e escolhe o poster |
| `verificar_*.sh` `check_ui.sh` | Conferências de ffprobe/quadro |

**Nada de quadro intermediário mora no repositório.** Tudo em `D:\Temp\poro3d-video\`
(`frames/`, `montagem/`, `fonts/`, `capas/`), fora do controle de versão.

---

## 2. Como regenerar tudo do zero

Pré-requisitos: distro WSL **`poro3d`** (é onde vivem o docker e o ffmpeg 6.1.1), imagem
`poro3d-train` construída e — só para a etapa `ui` — a stack de compose no ar.
Os comandos abaixo são para o **PowerShell do host** (o Git Bash reescreve caminhos
`/mnt/...` e engole `$VAR` dentro de `bash -c`; use PowerShell ou grave um `.sh` e
execute por caminho).

```powershell
# tudo, na ordem: fontes -> capas -> cartelas -> gráficos -> MP4 -> montagem
wsl -d poro3d -u root bash /mnt/d/Projetos/Poroelasticidade-3D/video/scripts/regerar.sh tudo
```

Etapa por etapa (cada uma pode rodar sozinha, quantas vezes quiser):

```powershell
$R = "/mnt/d/Projetos/Poroelasticidade-3D/video/scripts"

wsl -d poro3d -u root bash $R/regerar.sh fontes     # Space Grotesk + JetBrains Mono (OFL)
wsl -d poro3d -u root bash $R/regerar.sh capas      # página 1 dos 2 PDFs de tcc/ + contagem de páginas
wsl -d poro3d -u root bash $R/regerar.sh cartelas   # S1, S2, S7a, S8   (~4 min)
wsl -d poro3d -u root bash $R/regerar.sh dados      # S4, S5, S6        (~6 min)
wsl -d poro3d -u root bash $R/regerar.sh codifica   # sequências de PNG -> assets/*.mp4
wsl -d poro3d -u root bash $R/regerar.sh montagem   # camadas + trilhas + entregáveis + poster (~15 min)

# uma cartela só:
wsl -d poro3d -u root bash $R/regerar.sh cartelas s8
# uma cena de gráfico só (dentro do container):
wsl -d poro3d -u root docker run --rm -v /mnt/d/Projetos/Poroelasticidade-3D:/repo `
  -v /mnt/d/Temp/poro3d-video:/work -w /repo/video/scripts -e PYTHONPATH=/repo/video/scripts `
  -e PORO3D_REPO=/repo poro3d-train python /repo/video/scripts/gerar_s6.py --saida /work/frames --cena s6b
```

Refilmar a UI (**exige a stack no ar** e reabre trace IDs e horários novos — só faça se a
interface mudou de verdade; os MP4 de `assets/ui/` são o ativo entregue):

```powershell
wsl -d poro3d -u root docker compose -f /mnt/d/Projetos/Poroelasticidade-3D/compose.yml up -d
wsl -d poro3d -u root bash $R/regerar.sh ui
```

A montagem sozinha, em sub-etapas (`montar.sh`): `quadros` (camadas de texto) ·
`base` (trilhas sem perda) · `final` (sobreposição + codificação) · `poster`.
`FMTS=16x9` limita `base`/`quadros`/`final` a um formato só.

---

## 3. Que dado alimenta cada cena

| Cena | Tempo | Fonte do dado |
|---|---|---|
| S1 Gancho | 0,0–7,0 | `resultados/ml/comparacao/comparacao_modelos.json` — `baseline_fem.media_sample_wall_time_s_h5` (11,345 s), `modelos.gp.timing.t_per_sample_ms_mean` (2,6277 ms), `modelos.gp.fields_test.aggregate.r2` (0,9999894). O speedup (4 317×) é recalculado dos dois tempos medidos |
| S2 Título | 7,0–12,0 | Sem dado de resultado: só identidade. "2 TCCs" é a contagem real dos PDFs em `tcc/` |
| S3 Plataforma | 12,0–28,0 | Execução ao vivo: `localhost:3000` (preset Groningen com geometria TNO/Zenodo 17232638) e uma simulação FEniCSx real no worker |
| S4 Física validada | 28,0–41,0 | `resultados/terzaghi/{curves_profiles,summary}.json`, `resultados/mandel/{curva_pressao_central,summary}.json`, `resultados/cryer/{curva_pressao_central,summary}.json` |
| S5 Dados | 41,0–50,0 | `data/training/fem/features.npy` + `metadata.json` + `training_data.h5` (LHS, uma amostra de 50 passos, espectro de valores singulares) |
| S6 Modelos | 50,0–64,0 | `resultados/ml/comparacao/comparacao_modelos.json`, `resultados/ml/sobol/sobol_indices.json`, `resultados/ml/uq/uq_summary.json`, `data/training/fem/training_data.h5` |
| S7 Engenharia | 64,0–74,0 | `docs/architecture/adr/001-hexagonal-architecture.md`; Grafana Explore + Tempo (trace `1cdebe9b…`, 11,51 s); MLflow (`localhost:5000`) e Dagster (`localhost:3002`); `resultados/arquitetura/cobertura-testes.txt` (313 testes) |
| S8 Fecho | 74,0–82,0 | Página 1 real de `tcc/TCC_Engenharia_de_Software.pdf` e `tcc/TCC_Data_Science.pdf`, com a contagem de páginas lida com PyMuPDF (29 e 49) |

---

## 4. Publicar no LinkedIn

**Formato.** Suba o **`poro3d_linkedin_1x1.mp4`**. O quadrado ocupa mais altura no feed
mobile que o 16:9 e não sofre corte. Guarde o `poro3d_master_16x9.mp4` para YouTube,
site e arquivo.

**Duração e tamanho.** 82,000 s e 5,01 MiB estão muito abaixo dos limites do LinkedIn
(vídeo nativo aceita de 3 s a 10 min e até 5 GB). Nenhuma recodificação é necessária:
já sai em H.264 High@4.1, yuv420p, 30 fps, `+faststart`.

**Áudio.** O vídeo é mudo de propósito — o LinkedIn inicia a reprodução sem som, e toda
a informação é visual/textual. Não acrescente trilha: ela só criaria expectativa de
narração que não existe.

**Poster.** Envie `poro3d_poster.png` como miniatura personalizada. Ele é o pagamento do
gancho (`4 317 ×`, com `R² = 0,99999` e os dois tempos medidos), continua legível no
tamanho de miniatura e já traz a fonte do dado.

**Legenda.** Copie a seção 1 de `legenda_linkedin.md` (ou a seção 2, se quiser a versão
curta). As três primeiras linhas são o que aparece antes do "ver mais" — mantenha o
gancho ali. Publique os 3 comentários da seção 3 logo em seguida, na ordem: demonstração,
código, TCCs.

**Antes de publicar — checklist:**

1. Anexar `tcc/TCC_Engenharia_de_Software.pdf` e `tcc/TCC_Data_Science.pdf` ao
   Comentário 3 (ou publicá-los como documento em post separado). O repositório está
   **privado**, e por isso os comentários fixados não trazem nenhum link `blob` — a
   nota de operação em `legenda_linkedin.md`, seção 3, explica as duas rotas e traz os
   endereços prontos para o caso de o repositório virar público (com `main`, que é o
   branch que existe; **não há branch `master`**).
2. Reproduzir os 82 s uma vez no celular, com o som desligado, para conferir o autoplay.

> Os PDFs já estão com o **nome final** (`TCC_Engenharia_de_Software.pdf` e
> `TCC_Data_Science.pdf`, sem sufixo de rascunho). As miniaturas de S8 leem os dois PDFs
> **por caminho**, e a contagem de páginas impressa na cartela (29 e 49) vem do próprio
> arquivo — então, se algum dia eles forem reconstruídos (`python tcc/build_es.py` /
> `python tcc/build_ds.py` + conversão para PDF), refaça a cadeia, **um estágio por
> chamada**:
>
> ```powershell
> $R = "/mnt/d/Projetos/Poroelasticidade-3D/video/scripts"
> wsl -d poro3d -u root bash $R/regerar.sh capas        # relê os PDFs e reconta as páginas
> wsl -d poro3d -u root bash $R/regerar.sh cartelas s8  # só a cartela de fecho
> wsl -d poro3d -u root bash $R/regerar.sh codifica     # sequências de PNG -> assets/*.mp4
> wsl -d poro3d -u root bash $R/regerar.sh montagem     # entregáveis + poster
> ```

---

## 5. Desvios conhecidos e decisões registradas

- **Linha de base do MEF.** O vídeo usa 11,345 s/amostra (média medida no dataset) e não
  os 11,98 s do `progress.json`, o que dá 4 317× em vez de 4 559×. É a escolha
  conservadora e a mesma que `resultados/ml/uq/uq_summary.json` já declara. As duas bases
  aparecem em tela (rodapé de S1 e de S6b). Racional completo em `roteiro.md`
  ("Regra de honestidade") e em `legenda_linkedin.md`, seção 4.
- **Faixa das cenas de cartela.** As cartelas e gráficos sangram o quadro inteiro no 1:1 e
  não recebem a moldura de montagem; o texto de faixa da cena entra como tag em caixa alta
  no canto superior direito da própria cartela. Registrado em `roteiro.md`.
- **Paleta estendida de série** (`#f472b6`, `#e4e4e7`) registrada em `roteiro.md` e em
  `frontend/DESIGN.md`. Só para séries de gráfico.
- **Números do frontend com ponto decimal.** As capturas de S3b mostram
  `E = 14.4 GPa | ν = 0.2 | k = 1.9e-13 m²`, com ponto e não vírgula: é o texto do
  produto, não a camada do vídeo. Corrigir exige `Intl.NumberFormat('pt-BR')` nos painéis
  de material e fluido, **reconstruir a imagem de produção do frontend** (`node server.js`,
  sem *bind mount*), refilmar S3b e refazer a cadeia inteira de codificação — custo
  desproporcional para um detalhe ilegível no formato principal. **Fica pendente.**
- **Texto do preset de Groningen.** A descrição em
  `frontend/src/lib/reservoirs-database.ts` dizia "caixa de ~30×30 km ... (área real
  ~900 km²)" enquanto os campos carregam 35 800 × 46 300 m. **A fonte foi corrigida**
  (envelope de 35,8 × 46,3 km, área produtiva ~900 km²), mas a captura de S3b é anterior
  à correção e ainda mostra o texto antigo — só legível no master 16:9. A legenda da cena
  passou a declarar a geometria de fato visível nos campos. Refilmar exige o mesmo
  rebuild acima.
