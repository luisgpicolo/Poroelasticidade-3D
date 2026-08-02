#!/usr/bin/env bash
# Gera as sequencias de quadros PNG das 4 CARTELAS (S1, S2, S7a, S8).
#
# Executa DENTRO da imagem poro3d-train (Pillow 12 com FreeType 2.14, que le o
# eixo 'wght' das fontes variaveis). Idempotente: regravar por cima e seguro.
#
# Uso (host, Git Bash):
#   wsl -d poro3d -u root bash -c 'bash /mnt/d/Projetos/Poroelasticidade-3D/video/scripts/gerar_cartelas.sh'
#
# Pre-requisitos:
#   - fontes OFL em /mnt/d/Temp/poro3d-video/fonts (baixar_fontes.sh)
#   - capas dos TCCs em /mnt/d/Temp/poro3d-video/capas (gerar_capas_tcc.py)
set -euo pipefail

REPO="${REPO:-/mnt/d/Projetos/Poroelasticidade-3D}"
WORK="${WORK:-/mnt/d/Temp/poro3d-video}"

docker run --rm \
  -v "$REPO:/repo" \
  -v "$WORK:/work" \
  -w /repo/video/scripts \
  -e PYTHONPATH=/repo/video/scripts \
  -e PORO3D_FONTES=/work/fonts \
  -e PORO3D_CAPAS=/work/capas \
  -e PORO3D_QUADROS=/work/frames \
  -e PORO3D_REPO=/repo \
  poro3d-train \
  python /repo/video/scripts/gerar_cartelas.py "$@"
