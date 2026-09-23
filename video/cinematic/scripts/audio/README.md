# Trilha sonora — síntese própria

Sound design do filme de 72 s, **sintetizado do zero** com numpy/scipy: nenhum sample ou
música de terceiros, nenhum direito envolvido. Textura e pulso, sem melodia.

## Gerar

```bash
cd video/cinematic
python scripts/audio/generate_audio.py            # WAV + cue sheet + preview
python scripts/audio/generate_audio.py --no-preview
python scripts/audio/generate_audio.py --cue-only # só remede o WAV e reescreve o cue sheet
```

Leva ~2 min. Requer `numpy`, `scipy` e `ffmpeg` no PATH (a medição de loudness é feita com
`ffmpeg -af ebur128=peak=true`).

| saída | o que é |
|---|---|
| `out/trilha_72s.wav` | 48 kHz · 16 bits · estéreo · **exatamente 72,000 s** (3 456 000 amostras) |
| `out/cue_sheet.md` | todos os eventos (tempo, quadro, tipo) + a medição final |
| `out/trilha_preview.mp4` | vídeo preto 1080p com onda e espectro — **só para conferência** |

## Sincronia

Os tempos das cenas e dos cortes de impacto são **lidos de `src/timeline.ts`** em tempo de
execução (regex sobre `from: s(...)`), então mover uma cena e rodar o script de novo já
realinha sub-pulsos e whooshes. Os instantes dos *ticks* (números-herói repousando) estão na
lista `TICKS` no topo do script — se uma cena mudar o quadro em que o número repousa, ajuste
essa lista e regere. O cue sheet imprime o quadro a 30 fps de cada evento para conferência
contra a animação.

## Camadas

| camada | descrição |
|---|---|
| cama ambiente | drone em **Ré** (D1 = 36,708 Hz) com 9 parciais; 3 vozes por parcial com detune de ±2,8 cents (chorus) e vibrato de 0,05–0,11 Hz |
| passa-baixa lento | banco de 5 cortes (140 Hz … 3,6 kHz) com crossfade guiado por uma curva de brilho: escuro no gancho → abre no título → luminoso nas cenas de dados (pico em S6) → resolve no fecho |
| sub-pulso | 80 → 58 Hz, 150 ms, em cada corte de impacto; a cama abaixa 4,4 dB por 0,45 s para o corte ficar seco |
| whoosh | ruído com varredura de banda (300 Hz → 5,2 kHz), 340 ms, chegando ao pico no quadro do corte, pan alternado L↔R |
| tick | clique passa-faixa (1,8–5,2 kHz), decaimento de 16 ms, nos números que repousam |
| riser | 1,5 s antes do título (7,0 s) e do fecho (67,0 s): ruído subindo com trêmulo acelerando e senoide grave por baixo; corta seco no alvo |
| ar / grão | ruído rosa alto (segue o brilho) e ruído rosa grave constante, colando as camadas |
| fades | 0,30 s de entrada (o filme começa do preto) e **1,0 s** de saída |

## Mix

Laço de ajuste automático: limitador com look-ahead de 3 ms (teto de −1,8 dBFS) + ganho de
make-up, medindo com `ebur128` a cada iteração até **−16,0 LUFS integrado** com **true peak
≤ −1,0 dBTP**. O valor medido na última execução fica registrado em `out/cue_sheet.md`.

O render é **determinístico** (RNG com semente fixa `20260922`): duas execuções produzem
bytes idênticos — inclusive o dither TPDF de 1 LSB da conversão para 16 bits.

## Juntar ao filme

```bash
bash scripts/audio/mux.sh out/poro3d_2026_16x9_mudo.mp4 out/poro3d_2026_16x9.mp4
bash scripts/audio/mux.sh out/poro3d_2026_1x1_mudo.mp4  out/poro3d_2026_1x1.mp4
```

O vídeo é copiado (`-c:v copy`, sem recodificar) e o áudio vira AAC 192 kbps 48 kHz estéreo;
`-shortest` corta a trilha no fim do vídeo. A versão muda continua sendo entregável
(`out/poro3d_2026_16x9_mudo.mp4`) — no feed do LinkedIn o vídeo toca sem som e toda a
informação é visual.
