#!/usr/bin/env bash
# Renderiza a pagina 1 dos dois TCCs em miniatura (150 dpi) para a cartela S8.
#
# A imagem poro3d-train NAO traz PyMuPDF; ele e instalado no proprio container
# efemero (por isso --network host) e o resultado util — os PNG e o capas.json
# com a contagem REAL de paginas — fica no volume /work, fora do repositorio.
# Rodar de novo simplesmente reescreve os mesmos arquivos.
#
# Uso (host, Git Bash):
#   wsl -d poro3d -u root bash -c 'bash /mnt/d/Projetos/Poroelasticidade-3D/video/scripts/gerar_capas_tcc.sh'
set -euo pipefail

REPO="${REPO:-/mnt/d/Projetos/Poroelasticidade-3D}"
WORK="${WORK:-/mnt/d/Temp/poro3d-video}"

docker run --rm --network host \
  -v "$REPO:/repo" \
  -v "$WORK:/work" \
  -e PORO3D_REPO=/repo \
  -e PORO3D_CAPAS=/work/capas \
  poro3d-train \
  bash -c 'pip install --no-cache-dir --quiet --root-user-action=ignore pymupdf \
           && python /repo/video/scripts/gerar_capas_tcc.py'
