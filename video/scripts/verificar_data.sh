#!/usr/bin/env bash
# Verifica os MP4 das cenas S4/S5/S6: ffprobe (dimensoes, fps, duracao) e
# extracao de 3 quadros por clipe montados numa folha de contato para
# inspecao VISUAL.
#
# Uso (na distro WSL 'poro3d'):
#   bash /mnt/d/Projetos/Poroelasticidade-3D/video/scripts/verificar_data.sh
set -euo pipefail

ATIVOS="${ATIVOS:-/mnt/d/Projetos/Poroelasticidade-3D/video/assets/data}"
CONTATO="${CONTATO:-/mnt/d/Temp/poro3d-video/contato}"

CENAS=(
  s4a_terzaghi s4b_mandel s4c_cryer s4d_convergencia
  s5a_lhs s5b_amostra s5c_svd
  s6a_barras s6b_pareto s6c_sobol s6d_uq
)

mkdir -p "$CONTATO"

for cena in "${CENAS[@]}"; do
  mp4="$ATIVOS/$cena.mp4"
  dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$mp4")
  ffprobe -v error -select_streams v:0 \
    -show_entries stream=codec_name,width,height,r_frame_rate,nb_frames,pix_fmt \
    -of default=noprint_wrappers=1:nokey=1 "$mp4" \
    | paste -sd' ' - | sed "s|^|$cena  dur=${dur}s  |"

  # 3 quadros: 25 %, 60 % e ultimo instante util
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

echo "folhas de contato em $CONTATO"
