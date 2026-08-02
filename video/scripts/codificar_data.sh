#!/usr/bin/env bash
# Codifica as sequencias de quadros PNG das cenas S4/S5/S6 em MP4 H.264.
#
#   1080x1080 · 30 fps · libx264 · yuv420p · CRF 18 · preset slow · sem audio
#
# Uso (na distro WSL 'poro3d', que tem ffmpeg 6.1.1 nativo):
#   bash /mnt/d/Projetos/Poroelasticidade-3D/video/scripts/codificar_data.sh
#
# Variaveis de ambiente:
#   QUADROS  diretorio das sequencias  (padrao /mnt/d/Temp/poro3d-video/frames)
#   ATIVOS   diretorio dos MP4 finais  (padrao <repo>/video/assets/data)
set -euo pipefail

QUADROS="${QUADROS:-/mnt/d/Temp/poro3d-video/frames}"
ATIVOS="${ATIVOS:-/mnt/d/Projetos/Poroelasticidade-3D/video/assets/data}"

CENAS=(
  s4a_terzaghi
  s4b_mandel
  s4c_cryer
  s4d_convergencia
  s5a_lhs
  s5b_amostra
  s5c_svd
  s6a_barras
  s6b_pareto
  s6c_sobol
  s6d_uq
)

mkdir -p "$ATIVOS"

for cena in "${CENAS[@]}"; do
  origem="$QUADROS/$cena"
  if [ ! -d "$origem" ]; then
    echo "!! sequencia ausente: $origem" >&2
    exit 1
  fi
  n=$(find "$origem" -name 'quadro_*.png' | wc -l)
  echo "== $cena  ($n quadros)"
  ffmpeg -y -loglevel error -stats \
    -framerate 30 -i "$origem/quadro_%04d.png" \
    -c:v libx264 -pix_fmt yuv420p -crf 18 -preset slow \
    -profile:v high -level 4.0 -movflags +faststart -an \
    "$ATIVOS/$cena.mp4"
done

echo
echo "== verificacao (ffprobe)"
for cena in "${CENAS[@]}"; do
  ffprobe -v error -select_streams v:0 \
    -show_entries stream=width,height,r_frame_rate,nb_frames,codec_name,pix_fmt \
    -show_entries format=duration \
    -of default=noprint_wrappers=1 "$ATIVOS/$cena.mp4" \
    | tr '\n' ' ' | sed "s|^|$cena  |"
  echo
done
