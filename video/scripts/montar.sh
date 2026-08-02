#!/usr/bin/env bash
# =====================================================================
# MONTAGEM FINAL do video de lancamento do Poro3D.
#
#   poro3d_linkedin_1x1.mp4   1080x1080  (moldura: faixa + janela + barra)
#   poro3d_master_16x9.mp4    1920x1080  (tela cheia + lower third)
#
# Executar na distro WSL 'poro3d' (ffmpeg 6.1.1 nativo):
#   wsl -d poro3d -u root bash -c 'bash /mnt/d/.../video/scripts/montar.sh <etapa>'
#
# Etapas (idempotentes, podem rodar isoladas):
#   quadros  extrai os quadros-fonte do wipe e gera as camadas de texto
#   base     monta as duas trilhas de midia (intermediario SEM PERDA)
#   final    sobrepoe a camada de texto e codifica os entregaveis
#   poster   escolhe o quadro de capa
#   tudo     as quatro acima, em ordem
# =====================================================================
set -euo pipefail

REPO="${REPO:-/mnt/d/Projetos/Poroelasticidade-3D}"
WORK="${WORK:-/mnt/d/Temp/poro3d-video}"
TRAB="$WORK/montagem"
A="$REPO/video/assets"
OUT="$REPO/video"

mkdir -p "$TRAB/src" "$TRAB/ov1x1" "$TRAB/ov16x9" "$TRAB/base" "$TRAB/check"

# ---------------------------------------------------------------------
# 1) quadros-fonte do wipe + camadas de texto
# ---------------------------------------------------------------------
etapa_quadros() {
  echo "== quadros-fonte do wipe (S2 141..149 e S3a 0)"
  ffmpeg -y -loglevel error -i "$A/cards/s2_titulo.mp4" \
    -vf "select='between(n,141,149)'" -vsync 0 -start_number 141 \
    "$TRAB/src/s2_%03d.png"
  ffmpeg -y -loglevel error -i "$A/ui/s3a_home_dashboard.mp4" \
    -vf "select='eq(n,0)'" -vsync 0 -frames:v 1 "$TRAB/src/s3a_f0.png"
  ls "$TRAB/src"

  echo "== camadas de texto (Pillow, imagem poro3d-train)"
  docker run --rm \
    -v "$REPO:/repo" -v "$WORK:/work" \
    -e PORO3D_FONTES=/work/fonts -e PORO3D_TRAB=/work/montagem \
    -e PORO3D_FMTS="${FMTS:-1x1,16x9}" \
    -w /repo/video/scripts poro3d-train \
    python /repo/video/scripts/montagem_texto.py
  echo "  ov1x1 : $(find "$TRAB/ov1x1"  -name 'q_*.png' | wc -l) PNG"
  echo "  ov16x9: $(find "$TRAB/ov16x9" -name 'q_*.png' | wc -l) PNG"
}

# ---------------------------------------------------------------------
# 2) trilhas de midia (intermediario sem perda, x264 -qp 0)
# ---------------------------------------------------------------------
ENTRADAS=(
  "cards/s1_gancho"           "cards/s2_titulo"
  "ui/s3a_home_dashboard"     "ui/s3b_solver_config"
  "ui/s3c_run"                "ui/s3d_viewer3d"
  "data/s4a_terzaghi"         "data/s4b_mandel"
  "data/s4c_cryer"            "data/s4d_convergencia"
  "data/s5a_lhs"              "data/s5b_amostra"
  "data/s5c_svd"
  "data/s6a_barras"           "data/s6b_pareto"
  "data/s6c_sobol"            "data/s6d_uq"
  "cards/s7a_hexagonal"       "ui/s7b_trace"
  "ui/s7c_mlflow_dagster"     "cards/s8_fecho"
)
# quadros contratados no roteiro, na MESMA ordem
QUADROS=(210 150 120 120 120 120 105 105 90 90 90 90 90 105 105 105 105 90 120 90 240)
# 1 = captura de UI (1920x1080), 0 = cartela/grafico (1080x1080)
EH_UI=(0 0 1 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0 1 1 0)

args_entrada() {
  local a=()
  for e in "${ENTRADAS[@]}"; do a+=(-i "$A/$e.mp4"); done
  printf '%s\n' "${a[@]}"
}

# ---------------------------------------------------------------------
# RECORTE 1:1 das capturas de UI (sub-enquadramento em vez de encaixe)
#
# Encaixar 1920x1080 na janela de 1080x608 e um fator de 0,5625; o espectador
# de celular ainda reduz para ~400 px de largura (0,37), o que deixa a UI em
# ~0,21x do tamanho original -- textura, nao texto. Foram 23 s de 82 (28 % do
# video) sem nenhuma cadeia de texto legivel no formato principal.
#
# Aqui as tomadas de texto denso passam a ser recortadas em 1080x608 na REGIAO
# DE INTERESSE, sem NENHUMA reamostragem: a UI entra na janela em escala 1:1 de
# pixel (1,78x melhor que o encaixe, e sem perda de nitidez por reescala).
# As regioes foram escolhidas quadro a quadro para valerem do inicio ao fim de
# cada clipe, inclusive durante as rolagens e os Ken Burns das capturas:
#   s3b  painel "Configuracao da Simulacao" + barra lateral (a geometria de
#        Groningen 35 800 x 46 300 x 219 m fica legivel)
#   s3c  painel "Status da Simulacao": progresso, STEP, TEMPO, SOLVER e o log
#   s7b  cabecalho do Trace (ID + Duration 11,51 s) e a cascata de spans
#   s7c  tabela de detalhes/parametros do MLflow e, na virada, o grafo de
#        assets completo do Dagster (os 4 nos cabem no recorte)
# s3a (dashboard) e s3d (viewer 3D) continuam encaixados: sao tomadas
# graficas, nao de texto, e o enquadramento inteiro e a informacao.
recorte_1x1() {          # $1 = entrada -> imprime o filtro crop (ou vazio)
  case "$1" in
    ui/s3b_solver_config)  printf 'crop=1080:608:0:100' ;;
    ui/s3c_run)            printf 'crop=1080:608:820:120' ;;
    ui/s7b_trace)          printf 'crop=1080:608:150:200' ;;
    ui/s7c_mlflow_dagster) printf 'crop=1080:608:0:380' ;;
    *)                     printf '' ;;
  esac
}

grafo_base() {           # $1 = 1x1 | 16x9  -> imprime o filter_complex
  local fmt="$1" g="" n=${#ENTRADAS[@]}
  for ((i = 0; i < n; i++)); do
    local nq="${QUADROS[$i]}" pre="" rec=""
    if [ "${EH_UI[$i]}" = "1" ]; then
      [ "$fmt" = "1x1" ] && rec="$(recorte_1x1 "${ENTRADAS[$i]}")"
      if [ "${ENTRADAS[$i]}" = "ui/s3c_run" ]; then
        # unico clipe de UI sem Ken Burns na captura -> push-in de 4,5 % aqui.
        # supersampling 2x antes do zoompan: o passo de 1 px do recorte vira
        # 0,5 px na saida, o que elimina o tremor tipico do filtro.
        if [ "$fmt" = "1x1" ]; then
          pre="${rec},scale=2160:1216:flags=lanczos,zoompan=z='1+0.045*(1-pow(1-on/119,3))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1080x608:fps=30,pad=1080:1080:0:196:black"
        else
          pre="scale=3840:2160:flags=lanczos,zoompan=z='1+0.045*(1-pow(1-on/119,3))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1920x1080:fps=30"
        fi
      elif [ "$fmt" = "1x1" ]; then
        if [ -n "$rec" ]; then
          pre="${rec},pad=1080:1080:0:196:black"      # 1:1 de pixel, sem reescala
        else
          pre="scale=1080:608:flags=lanczos,pad=1080:1080:0:196:black"
        fi
      else
        pre="scale=1920:1080:flags=lanczos"
      fi
    else
      if [ "$fmt" = "1x1" ]; then
        pre="scale=1080:1080:flags=lanczos"
      else
        pre="scale=1080:1080:flags=lanczos,pad=1920:1080:420:0:black"
      fi
    fi
    # s3d_viewer3d: 135 quadros no ativo, 120 no roteiro -> reamostragem
    if [ "${ENTRADAS[$i]}" = "ui/s3d_viewer3d" ]; then
      pre="setpts=PTS*120/135,fps=30,$pre"
    fi
    g+="[$i:v]fps=30,${pre},setsar=1,trim=end_frame=${nq},setpts=PTS-STARTPTS[v$i];"
  done
  for ((i = 0; i < n; i++)); do g+="[v$i]"; done
  g+="concat=n=$n:v=1:a=0[base]"
  printf '%s' "$g"
}

etapa_base() {
  local fmts="${FMTS:-1x1,16x9}"
  for fmt in 1x1 16x9; do
    [[ "$fmts" == *"$fmt"* ]] || continue
    echo "== trilha de midia $fmt (intermediario sem perda)"
    grafo_base "$fmt" > "$TRAB/grafo_$fmt.txt"
    mapfile -t IN < <(args_entrada)
    ffmpeg -y -loglevel error -stats "${IN[@]}" \
      -filter_complex_script "$TRAB/grafo_$fmt.txt" -map "[base]" \
      -c:v libx264 -qp 0 -preset ultrafast -pix_fmt yuv420p -r 30 -an \
      "$TRAB/base/base_$fmt.mp4"
    ffprobe -v error -select_streams v:0 \
      -show_entries stream=width,height,r_frame_rate,nb_frames \
      -show_entries format=duration -of csv=p=0 "$TRAB/base/base_$fmt.mp4"
  done
}

# ---------------------------------------------------------------------
# 3) sobreposicao da camada de texto + codificacao final
# ---------------------------------------------------------------------
codifica() {             # $1 = 1x1|16x9  $2 = dir da camada  $3 = saida
  ffmpeg -y -loglevel error -stats \
    -i "$TRAB/base/base_$1.mp4" \
    -framerate 30 -i "$2/q_%05d.png" \
    -filter_complex "[0:v]format=rgba[b];[1:v]format=rgba[o];[b][o]overlay=0:0:format=rgb:eof_action=pass,format=yuv420p[out]" \
    -map "[out]" \
    -c:v libx264 -profile:v high -level 4.1 -pix_fmt yuv420p \
    -crf 18 -preset slow -movflags +faststart -r 30 -an "$3"
}

etapa_final() {
  local fmts="${FMTS:-1x1,16x9}"
  if [[ "$fmts" == *1x1* ]]; then
    echo "== poro3d_linkedin_1x1.mp4"
    codifica 1x1 "$TRAB/ov1x1" "$OUT/poro3d_linkedin_1x1.mp4"
  fi
  if [[ "$fmts" == *16x9* ]]; then
    echo "== poro3d_master_16x9.mp4"
    codifica 16x9 "$TRAB/ov16x9" "$OUT/poro3d_master_16x9.mp4"
  fi

  echo
  for f in "$OUT/poro3d_linkedin_1x1.mp4" "$OUT/poro3d_master_16x9.mp4"; do
    printf '%-34s ' "$(basename "$f")"
    ffprobe -v error -select_streams v:0 \
      -show_entries stream=codec_name,profile,level,width,height,r_frame_rate,nb_frames,pix_fmt \
      -show_entries format=duration,size -of csv=p=0 "$f" | tr '\n' ' '
    printf 'audio=%s\n' "$(ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 "$f" | wc -l)"
  done
}

# ---------------------------------------------------------------------
# 4) quadro de capa
# ---------------------------------------------------------------------
etapa_poster() {
  # Capa escolhida: o climax do gancho (S1) — "4 317x mais rapido, com
  # R2 = 0,99999" sobre os dois tempos medidos. E o unico quadro do filme que
  # continua legivel em miniatura, e ja carrega o dado e a fonte. O instante
  # (6,93 s) cai dentro do REPOUSO do contador, que vai de 5,90 s a 7,00 s: a
  # capa nao pode ser um quadro em que o numero ainda esta subindo.
  echo "== candidatos a capa"
  for t in 6.60 6.80 6.93 26.5 27.4; do
    ffmpeg -y -loglevel error -ss "$t" -i "$OUT/poro3d_linkedin_1x1.mp4" \
      -frames:v 1 "$TRAB/check/capa_$t.png"
  done
  ffmpeg -y -loglevel error -ss 6.93 -i "$OUT/poro3d_linkedin_1x1.mp4" \
    -frames:v 1 -pix_fmt rgb24 "$OUT/poro3d_poster.png"
  echo "== poro3d_poster.png"
  ffprobe -v error -select_streams v:0 -show_entries stream=width,height,pix_fmt \
    -of csv=p=0 "$OUT/poro3d_poster.png"
  ls -la "$OUT/poro3d_poster.png"
}

case "${1:-tudo}" in
  quadros) etapa_quadros ;;
  base)    etapa_base ;;
  final)   etapa_final ;;
  poster)  etapa_poster ;;
  tudo)    etapa_quadros; etapa_base; etapa_final; etapa_poster ;;
  *) echo "etapa desconhecida: $1" >&2; exit 2 ;;
esac
