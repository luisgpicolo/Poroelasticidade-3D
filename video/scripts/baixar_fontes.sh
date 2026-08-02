#!/usr/bin/env bash
# Baixa as fontes da identidade (licenca OFL) dos repositorios oficiais do
# Google Fonts para FORA do repositorio, em D:\Temp\poro3d-video\fonts.
#
#   Space Grotesk  — titulos/UI      (eixo variavel wght 300..700)
#   JetBrains Mono — numeros/tecnico (eixo variavel wght 100..800)
#
# Sao os arquivos VARIAVEIS: o diretorio ofl/<familia>/static/ nao existe nesses
# dois repositorios (retorna 404). O Pillow 12 + FreeType 2.14 da imagem
# poro3d-train le o eixo 'wght' via set_variation_by_axes, entao um unico .ttf
# por familia cobre todos os pesos usados nas cartelas.
#
# Uso (host, Git Bash):
#   bash /d/Projetos/Poroelasticidade-3D/video/scripts/baixar_fontes.sh
# ou dentro da distro:
#   wsl -d poro3d -u root bash -c 'bash /mnt/d/.../baixar_fontes.sh'
#
# Se a rede falhar, as cartelas caem para DejaVu Sans / DejaVu Sans Mono
# (fallback declarado no roteiro) — bastando apontar PORO3D_FONTES para um
# diretorio com SpaceGrotesk.ttf/JetBrainsMono.ttf substitutos.
set -euo pipefail

DESTINO="${DESTINO:-/d/Temp/poro3d-video/fonts}"
BASE="https://raw.githubusercontent.com/google/fonts/main/ofl"

mkdir -p "$DESTINO"

baixar() {
  local url="$1" arquivo="$2"
  echo "== $arquivo"
  curl -fsSL -o "$DESTINO/$arquivo" "$url"
  local n
  n=$(wc -c < "$DESTINO/$arquivo")
  if [ "$n" -lt 20000 ]; then
    echo "!! $arquivo tem apenas $n bytes — download invalido" >&2
    exit 1
  fi
  echo "   $n bytes"
}

baixar "$BASE/spacegrotesk/SpaceGrotesk%5Bwght%5D.ttf" "SpaceGrotesk.ttf"
baixar "$BASE/jetbrainsmono/JetBrainsMono%5Bwght%5D.ttf" "JetBrainsMono.ttf"

echo
echo "fontes em $DESTINO"
