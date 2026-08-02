#!/usr/bin/env bash
# S3c: webm gravado pelo Playwright (execucao REAL, 200 passos no worker
# FEniCSx) -> recorte da janela util e aceleracao para caber em 4,0 s.
#
# Janela util medida no proprio video (por inspecao de quadros):
#   IN  = 12,6 s -> botao "Executar Simulacao" ainda em repouso (pre-clique)
#   OUT = 29,4 s -> gauge em 100 %, log completo e o visualizador 3D ja montado
# Duracao capturada: 16,8 s -> 4,0 s  =>  setpts = 0,2381  (aceleracao 4,2x).
# Nada e cortado do MEIO: a execucao inteira esta no clipe, apenas acelerada.
set -euo pipefail

SRC=$(ls /mnt/d/Temp/poro3d-video/frames/s3c_video/*.webm | head -1)
DEST=/mnt/d/Projetos/Poroelasticidade-3D/video/assets/ui/s3c_run.mp4
IN=12.6
DUR=16.8
SPEED=0.238095

ffmpeg -y -hide_banner -loglevel warning \
  -ss "$IN" -t "$DUR" -i "$SRC" \
  -vf "setpts=${SPEED}*PTS,fps=30,scale=1920:1080:flags=lanczos,setsar=1,format=yuv420p" \
  -r 30 -c:v libx264 -pix_fmt yuv420p -crf 18 -preset slow -profile:v high -level 4.1 \
  -movflags +faststart -an "$DEST"

ffprobe -v error -select_streams v:0 \
  -show_entries stream=width,height,r_frame_rate,nb_frames,codec_name,pix_fmt \
  -show_entries format=duration,nb_streams -of default=noprint_wrappers=1 "$DEST"
