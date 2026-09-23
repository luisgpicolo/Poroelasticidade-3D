# Trilha — cue sheet (72,000 s)

Gerada por `scripts/audio/generate_audio.py` (síntese própria, sem samples de terceiros;
semente fixa 20260922 → render determinístico). Tempos em segundos do filme.

| t (s) | quadro @30 fps | evento | detalhe |
|---:|---:|---|---|
| 0,00 | 0 | cena | s1Hook — 7,0 s |
| 0,00 | 0 | fade-in | entrada de 0,30 s a partir do silêncio (filme começa do preto) |
| 5,50 | 165 | riser | 1,5 s — antes do título (S2) (resolve em 7,0 s) |
| 5,90 | 177 | tick | S1 · 4 317× repousa |
| 6,78 | 203 | whoosh | ruído com varredura de banda, 340 ms, pico no corte |
| 7,00 | 210 | cena | s2Title — 4,5 s |
| 7,00 | 210 | sub-pulso | 80 → 58 Hz, 150 ms |
| 11,28 | 338 | whoosh | ruído com varredura de banda, 340 ms, pico no corte |
| 11,50 | 345 | cena | s3Platform — 21,5 s |
| 11,50 | 345 | sub-pulso | 80 → 58 Hz, 150 ms |
| 32,78 | 983 | whoosh | ruído com varredura de banda, 340 ms, pico no corte |
| 33,00 | 990 | cena | s4Physics — 11,0 s |
| 33,00 | 990 | sub-pulso | 80 → 58 Hz, 150 ms |
| 34,63 | 1039 | tick | S4 · L2 Terzaghi 0,48 % |
| 37,37 | 1121 | tick | S4 · L2 Mandel 0,39 % |
| 40,10 | 1203 | tick | S4 · L2 Cryer 0,98 % |
| 43,78 | 1313 | whoosh | ruído com varredura de banda, 340 ms, pico no corte |
| 44,00 | 1320 | cena | s5Data — 6,5 s |
| 44,00 | 1320 | sub-pulso | 80 → 58 Hz, 150 ms |
| 50,28 | 1508 | whoosh | ruído com varredura de banda, 340 ms, pico no corte |
| 50,50 | 1515 | cena | s6Models — 10,0 s |
| 50,50 | 1515 | sub-pulso | 80 → 58 Hz, 150 ms |
| 51,63 | 1549 | tick | S6 · barra GP 0,21 % |
| 51,83 | 1555 | tick | S6 · barra MLP 1,22 % |
| 52,03 | 1561 | tick | S6 · barra PINN 1,69 % |
| 52,23 | 1567 | tick | S6 · barra FNO 5,69 % |
| 52,43 | 1573 | tick | S6 · barra RF 6,21 % |
| 56,00 | 1680 | tick | S6 · Pareto 4 317× |
| 60,28 | 1808 | whoosh | ruído com varredura de banda, 340 ms, pico no corte |
| 60,50 | 1815 | cena | s7Eng — 4,5 s |
| 60,50 | 1815 | sub-pulso | 80 → 58 Hz, 150 ms |
| 63,50 | 1905 | riser | 1,5 s — antes do fecho (S8) (resolve em 65,0 s) |
| 64,78 | 1943 | whoosh | ruído com varredura de banda, 340 ms, pico no corte |
| 65,00 | 1950 | cena | s8Close — 7,0 s |
| 65,00 | 1950 | sub-pulso | 80 → 58 Hz, 150 ms |
| 71,00 | 2130 | fade-out | 1,0 s até o silêncio |

## Camadas

| camada | conteúdo |
|---|---|
| cama ambiente | drone em Ré (D1 = 36,708 Hz) + 9 parciais, 3 vozes por parcial com detune de ±2,8 cents (chorus), passa-baixa evolutivo de 140 Hz a 3,6 kHz |
| evolução | escuro no gancho (0–7 s) → abre no título (7 s) → mais luminoso nas cenas de dados (44–60,5 s, brilho máximo em S6) → resolve no fecho (65–72 s) |
| sub-pulso | senoide 80 → 58 Hz com decaimento de 42 ms + transiente curto, em cada corte |
| whoosh | ruído branco com banco de 6 filtros passa-faixa cruzados numa varredura 300 Hz → 5,2 kHz, pan alternado L↔R |
| tick | clique passa-faixa 1,8–5,2 kHz + corpo em 2,24 kHz, decaimento de 16 ms |
| riser | ruído varrendo 260 Hz → 7 kHz com trêmulo acelerando (8 → 20 Hz) e senoide 110 → 440 Hz por baixo; corta seco no alvo |
| ar / grão | ruído rosa em banda alta (segue o brilho) e ruído rosa grave constante |

## Medição final (ffmpeg `ebur128=peak=true`)

| grandeza | alvo | medido |
|---|---|---|
| loudness integrado | −16,0 LUFS | −16,0 LUFS |
| true peak | ≤ −1,0 dBTP | −2,2 dBTP |
| pico de amostra | — | −2,2 dBFS |
| formato | 48 kHz · 16 bits · estéreo | idem |
| duração | 72,000 s | 72,000 s (3 456 000 amostras) |

## Uso

```bash
# trilha sobre o filme mudo (AAC 192 kbps, vídeo copiado)
bash scripts/audio/mux.sh out/poro3d_2026_16x9_mudo.mp4 out/poro3d_2026_16x9.mp4
```
