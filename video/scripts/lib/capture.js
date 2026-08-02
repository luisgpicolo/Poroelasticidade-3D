/**
 * Shared helpers for the launch-video UI captures (Playwright, deterministic
 * frame-by-frame). Every clip is produced as a numbered PNG sequence and later
 * muxed by ffmpeg at exactly 30 fps, so the on-screen speed is fully controlled
 * by us (never by the wall-clock speed of the screenshot loop).
 *
 * Run inside `mcr.microsoft.com/playwright:v1.49.0-noble` with `--network host`
 * via `video/scripts/run.sh` (playwright-core fica fora do repo, em
 * D:\Temp\poro3d-video\pw — veja o cabecalho de run.sh).
 */
const fs = require('fs');
const path = require('path');

const FPS = 30;

/** Cubic ease-in-out — the motion signature of the whole video (no linear pans). */
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** Ease-out only: fast start, gentle landing. Used for the orbit end. */
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const clamp01 = (t) => Math.max(0, Math.min(1, t));

function freshDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Sequential frame writer. `shot(page, opts)` writes the next zero-padded PNG.
 * `opts.clip` (CSS px) enables the Ken Burns crop: the context is rasterised at
 * deviceScaleFactor > 1 so the crop can be downscaled back to 1920x1080 by
 * ffmpeg without ever upsampling (i.e. the zoom stays sharp).
 */
function makeRecorder(dir) {
  freshDir(dir);
  let n = 0;
  return {
    get count() { return n; },
    async shot(page, opts = {}) {
      const file = path.join(dir, `f_${String(n).padStart(5, '0')}.png`);
      await page.screenshot({ path: file, caret: 'hide', ...opts });
      n += 1;
      return file;
    },
    /** Repeat the last written frame k times (cheap hold, pixel-identical). */
    hold(k) {
      if (n === 0) throw new Error('hold() before any frame');
      const src = path.join(dir, `f_${String(n - 1).padStart(5, '0')}.png`);
      for (let i = 0; i < k; i += 1) {
        fs.copyFileSync(src, path.join(dir, `f_${String(n).padStart(5, '0')}.png`));
        n += 1;
      }
    },
  };
}

/** Ken Burns clip rect for a 1920x1080 viewport: `z` = 1.00 .. 1.06 zoom. */
function kenBurns(z, cx = 0.5, cy = 0.5, W = 1920, H = 1080) {
  const w = W / z;
  const h = H / z;
  return { x: (W - w) * cx, y: (H - h) * cy, width: w, height: h };
}

async function launch(chromium, { deviceScaleFactor = 1, bypassCSP = false, locale = 'pt-BR', storageState } = {}) {
  const browser = await chromium.launch({
    args: [
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--hide-scrollbars',
      '--disable-lcd-text',
      '--force-color-profile=srgb',
      '--disable-features=IsolateOrigins,site-per-process',
    ],
  });
  const ctx = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor,
    colorScheme: 'dark',
    locale,
    timezoneId: 'America/Sao_Paulo',
    bypassCSP,
    ...(storageState ? { storageState } : {}),
    reducedMotion: 'no-preference',
  });
  ctx.setDefaultTimeout(120000);
  return { browser, ctx };
}

/** Smoothly scroll an element (or window) from `from` to `to` over `frames`. */
async function scrollSweep(page, recorder, { selector, from, to, frames, shotOpts = {} }) {
  for (let i = 0; i < frames; i += 1) {
    const t = easeInOut(clamp01(frames === 1 ? 1 : i / (frames - 1)));
    const y = from + (to - from) * t;
    await page.evaluate(
      ([sel, top]) => {
        const el = sel ? document.querySelector(sel) : null;
        if (el) el.scrollTop = top;
        else window.scrollTo(0, top);
      },
      [selector, y],
    );
    await recorder.shot(page, shotOpts);
  }
}

module.exports = { FPS, easeInOut, easeOut, clamp01, freshDir, makeRecorder, kenBurns, launch, scrollSweep };
