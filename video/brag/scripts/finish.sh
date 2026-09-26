#!/usr/bin/env bash
# Post-render finishing for one rendered file: loudness to -16 LUFS / -1.5 dBTP (limiter at -2 dBFS leaves AAC headroom so the true peak stays under -1 dBTP) (two-pass loudnorm,
# video stream copied), then the /brag poster step (best settled frame -> <name>.jpg, baked as frame 0).
# Usage: finish.sh <video.mp4> <poster.jpg> <poster_time_s>
set -euo pipefail
IN="$1"; POSTER="$2"; T="$3"
TMPA="${IN%.mp4}.loud.mp4"; TMPP="${IN%.mp4}.poster.mp4"
J=$(ffmpeg -hide_banner -nostats -i "$IN" -af loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json -f null - 2>&1 | sed -n '/^{/,/^}/p')
g() { echo "$J" | python -c "import json,sys;print(json.load(sys.stdin)['$1'])"; }
ffmpeg -y -loglevel error -i "$IN" -c:v copy \
  -af "loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=$(g input_i):measured_TP=$(g input_tp):measured_LRA=$(g input_lra):measured_thresh=$(g input_thresh):offset=$(g target_offset):linear=true,alimiter=limit=0.79:level=false" \
  -ar 48000 -c:a aac -b:a 192k -movflags +faststart "$TMPA"
mv "$TMPA" "$IN"
ffmpeg -y -loglevel error -ss "$T" -i "$IN" -frames:v 1 -q:v 2 "$POSTER"
ffmpeg -y -loglevel error -i "$IN" -i "$POSTER" \
  -filter_complex "[0:v][1:v]overlay=0:0:enable='eq(n,0)'[v]" \
  -map "[v]" -map 0:a? -c:v libx264 -crf 18 -preset slow -pix_fmt yuv420p \
  -c:a copy -movflags +faststart "$TMPP"
mv "$TMPP" "$IN"
