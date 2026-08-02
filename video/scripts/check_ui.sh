#!/usr/bin/env bash
# Extrai quadros de verificacao de um MP4 entregue (inspecao visual obrigatoria).
#   bash video/scripts/check_ui.sh s3a_home_dashboard 0.2 1.5 2.4 3.9
set -euo pipefail
NAME="${1:?uso: check_ui.sh <nome-do-mp4-sem-extensao> <t1> [t2 ...]}"
shift
SRC="/mnt/d/Projetos/Poroelasticidade-3D/video/assets/ui/${NAME}.mp4"
OUT="/mnt/d/Temp/poro3d-video/check"
mkdir -p "$OUT"
rm -f "${OUT}/${NAME}"_*.png
for t in "$@"; do
  ffmpeg -y -hide_banner -loglevel error -ss "$t" -i "$SRC" -frames:v 1 "${OUT}/${NAME}_${t}.png"
done
ffprobe -v error -select_streams v:0 \
  -show_entries stream=width,height,r_frame_rate,nb_frames,codec_name,pix_fmt \
  -show_entries format=duration,nb_streams -of default=noprint_wrappers=1 "$SRC"
ls -1 "${OUT}/${NAME}"_*.png
