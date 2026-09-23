/**
 * Biblioteca de captura da interface (S3 — Plataforma).
 *
 * Regras que valem para TODOS os shots:
 *  - laço determinístico de screenshots (nunca `recordVideo`): a velocidade em
 *    tela é a curva de easing que escolhemos, não a velocidade do navegador;
 *  - viewport 1920×1080 com `deviceScaleFactor: 2` (supersampling): o PNG sai
 *    3840×2160 e o MP4 final volta para 1920×1080 com Lanczos — texto nítido e,
 *    no 1:1, o recorte da região de interesse fica em escala 1:1 de pixel CSS;
 *  - `colorScheme: 'dark'`, sem barras de rolagem, cursor e caret ocultos;
 *  - cada shot escreve exatamente `frames` PNGs; o MP4 tem a mesma contagem.
 *
 * Uso (host, Node 24 + Playwright em D:/Temp/pw):
 *   cd D:/Temp/pw && NODE_PATH=D:/Temp/pw/node_modules \
 *     PLAYWRIGHT_BROWSERS_PATH=D:/Temp/pw-browsers \
 *     node D:/Desktop/Poro3D/video/cinematic/scripts/capture/<shot>.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const FPS = 30;
/** Sequências PNG (temporárias) e MP4 servido pelo Remotion via staticFile(). */
const FRAME_ROOT = process.env.FRAME_ROOT || 'D:/Temp/video/footage';
const MP4_ROOT =
  process.env.MP4_ROOT || 'D:/Desktop/Poro3D/video/cinematic/public/footage';
/** :3000 = frontend + backend FEM real; :4310 = build de produção (cloud). */
const BASE = process.env.BASE || 'http://localhost:3000';

/* ── Easing: a assinatura de movimento do filme (BRIEF §1). Nunca linear. ── */
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const lerp = (a, b, t) => a + (b - a) * t;

function freshDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * CSS injetado em toda página capturada: esconde o cursor (não faz parte da
 * ação em nenhum shot) e congela o único laço de animação infinito da barra
 * superior (o LED "breathing-dot"), que pulsaria fora do nosso controle de
 * quadro. Transições da própria aplicação ficam intactas — a transição de
 * entrada no painel é conteúdo, não ruído.
 */
const DETERMINISM_CSS = `
  *, *::before, *::after { cursor: none !important; }
  [style*="breathing-dot"] { animation: none !important; }
`;

/**
 * IMPORTANTE — GPU. O `chrome-headless-shell` (padrão do Playwright) só tem
 * WebGL por software (SwiftShader): medido neste host, cada screenshot da
 * página do herói custava ~20 s, e ~3,3 s numa página sem 3D. Com o headless
 * novo (`channel: 'chromium'`) e a GPU liberada, o mesmo quadro sai em ~0,09 s
 * (ANGLE / NVIDIA GTX 1060 / Direct3D11). Toda a captura depende disso.
 */
async function launch(chromium, opts = {}) {
  const browser = await chromium.launch({
    channel: 'chromium',
    args: [
      '--hide-scrollbars',
      '--force-color-profile=srgb',
      '--ignore-gpu-blocklist',
      '--enable-gpu-rasterization',
      '--enable-zero-copy',
      '--disable-lcd-text',
    ],
  });
  const ctx = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
    locale: 'en-US',
    timezoneId: 'America/Sao_Paulo',
    reducedMotion: 'no-preference',
    ...opts,
  });
  ctx.setDefaultTimeout(120000);
  await ctx.addInitScript(() => {
    // O guia de primeira visita ("VIEW GUIDE" / tour guiado) cobriria a
    // interface com um backdrop: a marca de "já visto" é gravada antes de
    // qualquer render. As chaves são as do próprio app
    // (src/lib/onboarding-tour.ts e components/onboarding/workspace-guide.tsx).
    try {
      localStorage.setItem('poro3d_onboarding_tour', 'completed');
      for (const route of ['/', '/dashboard', '/simulations', '/simulations/[id]', '/solver', '/settings']) {
        localStorage.setItem(`poro3d_workspace_guide:${route}`, 'seen');
      }
    } catch { /* contexto sem storage */ }
  });
  return { browser, ctx };
}

/** Prepara a página: CSS de determinismo + fecha o guia se ele tiver aberto. */
async function prepare(page) {
  await page.addStyleTag({ content: DETERMINISM_CSS }).catch(() => {});
  const close = page.locator('[aria-label="Close guide"]');
  if (await close.count()) {
    await close.first().click().catch(() => {});
    await page.waitForTimeout(500);
  }
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(300);
}

/**
 * Escritor sequencial de quadros. `clip` é opcional (recorte em px CSS) e
 * permite Ken Burns feito na própria captura, sem reamostragem.
 */
function makeRecorder(shot) {
  const dir = freshDir(path.join(FRAME_ROOT, shot));
  let n = 0;
  return {
    dir,
    get count() {
      return n;
    },
    async shot(page, opts = {}) {
      const file = path.join(dir, `f_${String(n).padStart(5, '0')}.png`);
      await page.screenshot({ path: file, caret: 'hide', animations: 'allow', ...opts });
      n += 1;
      return file;
    },
    /** Avança o contador depois de um arquivo escrito à mão em `dir`. */
    bump() {
      n += 1;
    },
    /** Repete o último quadro k vezes (pausa barata, idêntica pixel a pixel). */
    hold(k) {
      if (n === 0) throw new Error('hold() antes do primeiro quadro');
      const src = path.join(dir, `f_${String(n - 1).padStart(5, '0')}.png`);
      for (let i = 0; i < k; i += 1) {
        fs.copyFileSync(src, path.join(dir, `f_${String(n).padStart(5, '0')}.png`));
        n += 1;
      }
    },
  };
}

/**
 * Gravador auxiliar em diretório próprio, usado quando um trecho precisa ser
 * capturado "a toda" (um evento de tempo real, como a execução do solver) e só
 * depois reamostrado para a duração que a cena reserva.
 */
function makeRawRecorder(shot) {
  const dir = freshDir(path.join(FRAME_ROOT, `_raw_${shot}`));
  let n = 0;
  return {
    dir,
    get count() {
      return n;
    },
    async shot(page, opts = {}) {
      const file = path.join(dir, `r_${String(n).padStart(5, '0')}.png`);
      await page.screenshot({ path: file, caret: 'hide', animations: 'allow', ...opts });
      n += 1;
      return file;
    },
  };
}

/**
 * Anexa `count` quadros do gravador cru ao gravador principal, escolhidos em
 * intervalos regulares. É o "acelerado por cortes" do BRIEF feito de forma
 * honesta: nenhum trecho é removido do meio, o tempo inteiro é comprimido.
 * Devolve o fator de aceleração medido.
 */
function appendResampled(rec, raw, count) {
  const files = fs.readdirSync(raw.dir).filter((f) => f.endsWith('.png')).sort();
  if (files.length === 0) throw new Error('nenhum quadro cru para reamostrar');
  for (let i = 0; i < count; i += 1) {
    const src = files[Math.round((i * (files.length - 1)) / Math.max(1, count - 1))];
    fs.copyFileSync(path.join(raw.dir, src), path.join(rec.dir, `f_${String(rec.count).padStart(5, '0')}.png`));
    rec.bump();
  }
  return files.length / count;
}

/** Rola um elemento (ou a janela) de `from` a `to` com easing cúbico. */
async function scrollSweep(page, rec, { selector, from, to, frames, shotOpts = {} }) {
  for (let i = 0; i < frames; i += 1) {
    const t = easeInOut(clamp01(frames === 1 ? 1 : i / (frames - 1)));
    const y = lerp(from, to, t);
    await page.evaluate(
      ([sel, top]) => {
        const el = sel ? document.querySelector(sel) : null;
        if (el) el.scrollTop = top;
        else window.scrollTo(0, top);
      },
      [selector, y],
    );
    await rec.shot(page, shotOpts);
  }
}

/**
 * Codifica a sequência em MP4. A saída volta para 1920×1080 (downscale Lanczos
 * do raster 2×): é a resolução em que o 16:9 entra em tela cheia e em que o
 * recorte do 1:1 fica em escala 1:1 de pixel CSS.
 */
function encode(shot, expectedFrames) {
  const dir = path.join(FRAME_ROOT, shot);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png'));
  if (expectedFrames && files.length !== expectedFrames) {
    throw new Error(`${shot}: ${files.length} quadros, esperados ${expectedFrames}`);
  }
  fs.mkdirSync(MP4_ROOT, { recursive: true });
  const out = path.join(MP4_ROOT, `${shot}.mp4`);
  execFileSync(
    'ffmpeg',
    [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-framerate', String(FPS),
      '-i', path.join(dir, 'f_%05d.png'),
      '-vf', 'scale=1920:1080:flags=lanczos',
      '-r', String(FPS),
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '16',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      out,
    ],
    { stdio: 'inherit' },
  );
  console.log(`${shot}: ${files.length} quadros -> ${out}`);
  return out;
}

module.exports = {
  FPS, BASE, FRAME_ROOT, MP4_ROOT,
  easeInOut, easeOut, clamp01, lerp,
  freshDir, launch, prepare, makeRecorder, makeRawRecorder, appendResampled, scrollSweep, encode,
};
