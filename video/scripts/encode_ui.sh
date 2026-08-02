#!/usr/bin/env bash
# Frame sequence -> H.264 1920x1080 @ 30 fps, no audio (contrato do roteiro).
# Frames may vary in pixel size (Ken Burns crops): the scale filter is
# re-initialised per input change, and every frame lands at exactly 1920x1080.
#
#   bash video/scripts/encode_ui.sh s3a s3a_home_dashboard [setpts_factor]
set -euo pipefail

NAME="${1:?uso: encode_ui.sh <dir-de-frames> <nome-do-mp4> [fator-setpts]}"
OUT="${2:?}"
SPEED="${3:-1}"            # 1 = tempo real; 0.25 = 4x mais rapido

FRAMES="/mnt/d/Temp/poro3d-video/frames/${NAME}"
DEST="/mnt/d/Projetos/Poroelasticidade-3D/video/assets/ui/${OUT}.mp4"

VF="scale=1920:1080:flags=lanczos:force_original_aspect_ratio=disable,setsar=1,format=yuv420p"
if [ "$SPEED" != "1" ]; then VF="setpts=${SPEED}*PTS,${VF}"; fi

ffmpeg -y -hide_banner -loglevel warning \
  -framerate 30 -i "${FRAMES}/f_%05d.png" \
  -vf "$VF" -r 30 \
  -c:v libx264 -pix_fmt yuv420p -crf 18 -preset slow -profile:v high -level 4.1 \
  -movflags +faststart -an \
  "$DEST"

ffprobe -v error -select_streams v:0 \
  -show_entries stream=width,height,r_frame_rate,nb_frames,codec_name,pix_fmt \
  -show_entries format=duration -of default=noprint_wrappers=1 "$DEST"
