#!/usr/bin/env bash
# Verifica os MP4 das CARTELAS S1/S2/S7a/S8:
#   1. ffprobe   — codec, dimensoes, fps, pix_fmt, n de quadros e duracao, com
#                  ASSERCAO contra a duracao contratada no roteiro;
#   2. extracao  — 3 quadros por clipe (25 %, 60 % e ultimo instante util) para
#                  INSPECAO VISUAL, montados numa folha de contato.
#
# Uso (na distro WSL 'poro3d'):
#   bash /mnt/d/Projetos/Poroelasticidade-3D/video/scripts/verificar_cartelas.sh
set -euo pipefail

ATIVOS="${ATIVOS:-/mnt/d/Projetos/Poroelasticidade-3D/video/assets/cards}"
CONTATO="${CONTATO:-/mnt/d/Temp/poro3d-video/contato}"

# cena : duracao contratada (s) : quadros
CENAS=(
  "s1_gancho:7.000:210"
  "s2_titulo:5.000:150"
  "s7a_hexagonal:3.000:90"
  "s8_fecho:8.000:240"
)

mkdir -p "$CONTATO"
falhas=0

for item in "${CENAS[@]}"; do
  IFS=':' read -r cena alvo quadros <<< "$item"
  mp4="$ATIVOS/$cena.mp4"

  # um campo por chamada: a ORDEM de saida do ffprobe segue a struct interna,
  # nao a ordem pedida em -show_entries (foi assim que a 1a versao se enganou)
  campo() {
    ffprobe -v error -select_streams v:0 -show_entries "stream=$1" \
      -of default=noprint_wrappers=1:nokey=1 "$mp4"
  }
  dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$mp4")
  codec=$(campo codec_name); w=$(campo width); h=$(campo height)
  fps=$(campo r_frame_rate); nb=$(campo nb_frames); pix=$(campo pix_fmt)

  ok="OK"
  [ "$codec" = "h264" ] || { ok="FALHA(codec=$codec)"; falhas=$((falhas + 1)); }
  [ "$w" = "1080" ] && [ "$h" = "1080" ] || { ok="FALHA(${w}x${h})"; falhas=$((falhas + 1)); }
  [ "$fps" = "30/1" ] || { ok="FALHA(fps=$fps)"; falhas=$((falhas + 1)); }
  [ "$pix" = "yuv420p" ] || { ok="FALHA(pix=$pix)"; falhas=$((falhas + 1)); }
  [ "$nb" = "$quadros" ] || { ok="FALHA(nb=$nb!=$quadros)"; falhas=$((falhas + 1)); }
  awk -v d="$dur" -v a="$alvo" 'BEGIN{exit !(d-a < 0.001 && a-d < 0.001)}' \
    || { ok="FALHA(dur=$dur!=$alvo)"; falhas=$((falhas + 1)); }

  printf '%-16s %s %sx%s %s %s quadros=%s dur=%ss  %s\n' \
    "$cena" "$codec" "$w" "$h" "$fps" "$pix" "$nb" "$dur" "$ok"

  # 3 quadros para inspecao visual
  t1=$(awk -v d="$dur" 'BEGIN{printf "%.3f", d*0.25}')
  t2=$(awk -v d="$dur" 'BEGIN{printf "%.3f", d*0.60}')
  t3=$(awk -v d="$dur" 'BEGIN{printf "%.3f", d-0.04}')
  k=0
  for t in "$t1" "$t2" "$t3"; do
    k=$((k + 1))
    ffmpeg -y -loglevel error -ss "$t" -i "$mp4" -frames:v 1 \
      "$CONTATO/${cena}_q${k}.png"
  done
  ffmpeg -y -loglevel error \
    -i "$CONTATO/${cena}_q1.png" -i "$CONTATO/${cena}_q2.png" \
    -i "$CONTATO/${cena}_q3.png" \
    -filter_complex "[0:v][1:v][2:v]hstack=inputs=3,scale=1920:-1" \
    "$CONTATO/${cena}_contato.png"
done

echo
if [ "$falhas" -eq 0 ]; then
  echo "todas as cartelas conformes · folhas de contato em $CONTATO"
else
  echo "$falhas verificacao(oes) FALHARAM" >&2
  exit 1
fi
