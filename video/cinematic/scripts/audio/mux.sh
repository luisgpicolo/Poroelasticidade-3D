#!/usr/bin/env bash
# Poro3D — cola a trilha sintetizada num MP4 mudo, sem recodificar o vídeo.
#
#   bash scripts/audio/mux.sh <entrada_muda.mp4> [saida.mp4] [trilha.wav]
#
# Padrões: saída = <entrada sem .mp4>_com_trilha.mp4 · trilha = out/trilha_72s.wav
# O vídeo é copiado (-c:v copy); o áudio vira AAC 192 kbps 48 kHz estéreo.
# -shortest corta a trilha no fim do vídeo (útil para clipes de teste mais curtos).

set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
project="$(cd "$here/../.." && pwd)"

in="${1:-}"
if [[ -z "$in" ]]; then
  echo "uso: bash scripts/audio/mux.sh <entrada_muda.mp4> [saida.mp4] [trilha.wav]" >&2
  exit 2
fi
out="${2:-${in%.mp4}_com_trilha.mp4}"
track="${3:-$project/out/trilha_72s.wav}"

[[ -f "$in" ]]    || { echo "erro: vídeo de entrada não encontrado: $in" >&2; exit 1; }
[[ -f "$track" ]] || { echo "erro: trilha não encontrada: $track (rode scripts/audio/generate_audio.py)" >&2; exit 1; }

ffmpeg -y -hide_banner -loglevel error \
  -i "$in" -i "$track" \
  -map 0:v:0 -map 1:a:0 \
  -c:v copy \
  -c:a aac -b:a 192k -ar 48000 -ac 2 \
  -movflags +faststart \
  -shortest \
  "$out"

echo "→ $out"
ffprobe -v error -show_entries stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels,bit_rate,duration \
  -of default=noprint_wrappers=1 "$out"
