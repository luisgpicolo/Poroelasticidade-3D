#!/usr/bin/env bash
# =====================================================================
# REGERACAO COMPLETA do video de lancamento do Poro3D, do zero.
#
# Cada etapa e IDEMPOTENTE: pode ser repetida a vontade e reescreve os
# mesmos arquivos. Nada e apagado; os quadros intermediarios ficam FORA do
# repositorio, em $WORK (padrao /mnt/d/Temp/poro3d-video).
#
# Executar SEMPRE na distro WSL 'poro3d' (e onde o docker e o ffmpeg vivem):
#   wsl -d poro3d -u root bash /mnt/d/Projetos/Poroelasticidade-3D/video/scripts/regerar.sh <etapa>
#
# Etapas:
#   fontes    baixa Space Grotesk + JetBrains Mono (OFL) para $WORK/fonts
#   capas     renderiza a pagina 1 dos dois PDFs de tcc/ em $WORK/capas
#   ui        refilma as 6 capturas de UI com Playwright (EXIGE a stack no ar)
#   cartelas  quadros das cartelas S1/S2/S7a/S8 (Pillow)
#   dados     quadros dos graficos S4/S5/S6 (matplotlib)
#   codifica  transforma as sequencias de quadros nos MP4 de video/assets/
#   montagem  camadas de texto + as duas trilhas + os dois entregaveis + poster
#   grafico   cartelas + dados + codifica            (sem refilmar a UI)
#   tudo      fontes + capas + cartelas + dados + codifica + montagem
#
# A etapa 'ui' NAO entra em 'tudo' de proposito: refilmar exige a stack de
# compose no ar (frontend, backend, worker, Grafana/Tempo, MLflow, Dagster) e
# reabre trace IDs e horarios novos. Os MP4 de video/assets/ui/ sao o ativo
# entregue; so refilme quando a UI de fato mudar.
# =====================================================================
set -euo pipefail

REPO="${REPO:-/mnt/d/Projetos/Poroelasticidade-3D}"
WORK="${WORK:-/mnt/d/Temp/poro3d-video}"
S="$REPO/video/scripts"

# docker: flags SEMPRE inline (agrupa-las numa variavel de shell as expande
# vazias e o container sobe sem os volumes)
train() {                # roda um comando python na imagem poro3d-train
  docker run --rm \
    -v "$REPO:/repo" -v "$WORK:/work" \
    -w /repo/video/scripts \
    -e PYTHONPATH=/repo/video/scripts \
    -e PORO3D_FONTES=/work/fonts \
    -e PORO3D_CAPAS=/work/capas \
    -e PORO3D_QUADROS=/work/frames \
    -e PORO3D_REPO=/repo \
    poro3d-train "$@"
}

etapa_fontes()   { bash "$S/baixar_fontes.sh"; }
etapa_capas()    { bash "$S/gerar_capas_tcc.sh"; }

etapa_ui() {
  for js in ui_s3a_home_dashboard.js ui_s3b_solver_config.js ui_s3c_run.js \
            ui_s3d_viewer3d.js ui_s7b_trace.js ui_s7c_mlflow_dagster.js; do
    echo "== $js"
    bash "$S/run.sh" "$js"
  done
  bash "$S/encode_ui.sh"
  bash "$S/encode_s3c.sh"
}

etapa_cartelas() { train python /repo/video/scripts/gerar_cartelas.py "$@"; }

etapa_dados() {
  train python /repo/video/scripts/gerar_s4.py --saida /work/frames
  train python /repo/video/scripts/gerar_s5.py --saida /work/frames
  train python /repo/video/scripts/gerar_s6.py --saida /work/frames
}

etapa_codifica() {
  bash "$S/codificar_cartelas.sh"
  bash "$S/codificar_data.sh"
}

etapa_montagem() { bash "$S/montar.sh" tudo; }

case "${1:-tudo}" in
  fontes)   etapa_fontes ;;
  capas)    etapa_capas ;;
  ui)       etapa_ui ;;
  cartelas) shift || true; etapa_cartelas "$@" ;;
  dados)    etapa_dados ;;
  codifica) etapa_codifica ;;
  montagem) etapa_montagem ;;
  grafico)  etapa_cartelas; etapa_dados; etapa_codifica ;;
  tudo)     etapa_fontes; etapa_capas; etapa_cartelas; etapa_dados
            etapa_codifica; etapa_montagem ;;
  *) echo "etapa desconhecida: $1" >&2; exit 2 ;;
esac
