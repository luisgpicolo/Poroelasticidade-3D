/**
 * S3d — "results": a página de resultado da execução do S3c. Campo de pressão
 * em Turbo, órbita suave (arrasto real no canvas), varredura da linha do tempo,
 * troca de campo (pressão → deslocamento) e as abas de perfis.
 *
 * 246 quadros a 30 fps (240 consumidos pela cena + 6 de sobra para o corte).
 *
 *   f000-011  assentamento no campo de pressão
 *   f012-095  órbita: arrasto real no canvas, easing cúbico
 *   f096-155  varredura da linha do tempo (o mesmo <input type=range> do produto)
 *   f156-197  troca de campo: pressão → deslocamento
 *   f198-245  aba Profiles: Curves → Space-time
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { BASE, FRAME_ROOT, launch, prepare, makeRecorder, encode, easeInOut, clamp01, lerp } = require('./lib');

const SHOT = 's3d_results';
const FRAMES = Number(process.env.FRAMES || 246);

/** Move a linha do tempo como o produto move: setter nativo + evento React. */
const setTimeline = (page, value) =>
  page.evaluate((v) => {
    const el = [...document.querySelectorAll('input[type=range]')].find((i) =>
      (i.getAttribute('aria-label') || '').toLowerCase().startsWith('timeline'),
    );
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(Math.round(v)));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, value);

(async () => {
  const run = JSON.parse(fs.readFileSync(path.join(FRAME_ROOT, '_run.json'), 'utf8'));
  const storageState = JSON.parse(fs.readFileSync(path.join(FRAME_ROOT, '_run_state.json'), 'utf8'));
  const rec = makeRecorder(SHOT);
  const { browser, ctx } = await launch(chromium, { storageState });
  const page = await ctx.newPage();

  await page.goto(`${run.base}/simulations/${run.simId}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('canvas', { timeout: 120000 });

  // Espera a malha e os quadros: o cabeçalho troca "loading frames…" pelo
  // número de quadros disponíveis.
  let loaded = null;
  for (let i = 0; i < 40; i += 1) {
    await page.waitForTimeout(5000);
    loaded = await page.evaluate(() => {
      const t = document.body.innerText;
      const el = [...document.querySelectorAll('input[type=range]')].find((x) =>
        (x.getAttribute('aria-label') || '').toLowerCase().startsWith('timeline'),
      );
      return {
        frames: (t.match(/(\d+) available frames/) || [])[1],
        max: el ? Number(el.max) : -1,
        elements: (t.match(/([\d,]+) display elements/) || [])[1],
        loading: /LOADING MESH|loading frames/.test(t),
      };
    });
    if (!loaded.loading && loaded.max > 0) break;
  }
  console.log('resultado carregado', JSON.stringify(loaded));
  await prepare(page);
  await page.waitForTimeout(2500);

  /* campo de pressão (Turbo) */
  await page.locator('button', { hasText: /^Pressure$/ }).first().click();
  await page.waitForTimeout(3500);

  const canvas = await page.evaluate(() => {
    const r = document.querySelector('canvas').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const CX = Math.round(canvas.x + canvas.w / 2);
  const CY = Math.round(canvas.y + canvas.h / 2);
  console.log('canvas', JSON.stringify(canvas));

  const TMAX = Math.max(1, loaded.max);
  await setTimeline(page, 0);
  await page.waitForTimeout(1200);

  /* ── f000-011 · assentamento ─────────────────────────────────────────── */
  await rec.shot(page);
  rec.hold(11);

  /* ── f012-095 · órbita (arrasto real) ────────────────────────────────── */
  const ORBIT = 84;
  const DX = 300;
  const DY = -40;
  await page.mouse.move(CX, CY);
  await page.mouse.down();
  for (let i = 1; i <= ORBIT; i += 1) {
    const t = easeInOut(clamp01(i / ORBIT));
    await page.mouse.move(CX + DX * t, CY + DY * t);
    await rec.shot(page);
  }
  await page.mouse.up();

  /* ── f096-155 · varredura da linha do tempo ──────────────────────────── */
  const SCRUB = 60;
  for (let i = 1; i <= SCRUB; i += 1) {
    const t = easeInOut(clamp01(i / SCRUB));
    await setTimeline(page, lerp(0, TMAX, t));
    await rec.shot(page);
  }

  /* ── f156-197 · troca de campo: pressão → deslocamento ───────────────── */
  await page.locator('button', { hasText: /^Displacement$/ }).first().click();
  for (let i = 0; i < 42; i += 1) await rec.shot(page);

  /* ── f198-245 · abas de perfis ───────────────────────────────────────── */
  const profiles = page.locator('button', { hasText: /^Profiles$/ }).first();
  if (await profiles.count()) await profiles.click().catch(() => {});
  for (let i = 0; i < 16; i += 1) await rec.shot(page);
  const spacetime = page.locator('button', { hasText: /^Space-time$/ }).first();
  if (await spacetime.count()) await spacetime.click().catch(() => {});
  while (rec.count < FRAMES) await rec.shot(page);

  fs.writeFileSync(
    `${rec.dir}/_meta.json`,
    JSON.stringify({ base: run.base, simId: run.simId, computeMode: run.computeMode, frames: rec.count, loaded }, null, 2),
  );
  console.log(`${SHOT} frames =`, rec.count);
  await browser.close();
  encode(SHOT, FRAMES);
})();
