/**
 * S3d — o clipe principal: o visualizador 3D em movimento.
 *
 * HONESTIDADE: o script executa PRIMEIRO uma simulacao FEM real no worker
 * FEniCSx (pagina /solver, geometria padrao de coluna 1 x 1 x 10 m — o caso de
 * consolidacao de Terzaghi —, Tet10/Taylor-Hood, 100 passos em 10 s) e so
 * entao filma o resultado dessa execucao. O app redireciona sozinho para
 * /simulations/{id}; a captura continua na MESMA sessao, entao todo campo
 * exibido vem do solver real (nada de dado semeado ou analitico).
 *
 * Coreografia (135 quadros @ 30 fps = 4,50 s, continuos):
 *   0,00-0,33 s  assentamento no campo de PRESSAO (Turbo)
 *   0,33-2,13 s  orbita da camera ~98 graus (arrasto real do mouse no canvas)
 *                + linha do tempo avancando (frame 4 -> 20)
 *   2,13-2,27 s  liga o plano de CORTE
 *   2,27-3,23 s  varredura do plano de corte (100 % -> 18 %) + orbita + tempo
 *   3,23-4,50 s  corte reabrindo + orbita ate ~124 graus + tempo ate o fim
 *
 * Tecnica: laco deterministico de screenshots (nao recordVideo) — e o unico
 * jeito de a orbita ter velocidade constante e reproduzivel.
 */
const fs = require('fs');
const { chromium } = require('playwright-core');
const { makeRecorder, launch, easeInOut, clamp01 } = require('./lib/capture');

const FRAMES = '/frames/s3d';
const BASE = process.env.FRONTEND || 'http://localhost:3000';
const TIME_STEPS = '100';
const TOTAL_TIME = '10';

/** Move um <input type=range> como o usuario moveria (setter nativo + evento React). */
const setRange = (page, aria, value) => page.evaluate(([a, v]) => {
  const all = [...document.querySelectorAll('input[type=range]')];
  const el = a === 'timeline'
    ? all.find((i) => (i.getAttribute('aria-label') || '').startsWith('Posição na linha'))
    : all.find((i) => !(i.getAttribute('aria-label') || '').startsWith('Posição na linha'));
  if (!el) return false;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, String(Math.round(v)));
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}, [aria, value]);

const lerp = (a, b, t) => a + (b - a) * t;

(async () => {
  const rec = makeRecorder(FRAMES);
  const { browser, ctx } = await launch(chromium, { deviceScaleFactor: 1 });
  await ctx.addInitScript(() => localStorage.setItem('poro3d_deployment_mode', 'local'));
  const page = await ctx.newPage();

  /* ---------- 1) execucao FEM real ---------------------------------------- */
  await page.goto(`${BASE}/solver`, { waitUntil: 'networkidle' });
  await page.waitForSelector('text=Configuração da Simulação');
  await page.waitForTimeout(2500);
  for (const [label, value] of [['Time steps', TIME_STEPS], ['Tempo total (s)', TOTAL_TIME]]) {
    const input = page.locator(`label:has-text("${label}")`).locator('xpath=following::input[1]').first();
    await input.scrollIntoViewIfNeeded();
    await input.fill(value);
  }
  const run = page.locator('button', { hasText: 'Executar Simulação' }).first();
  await run.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await run.click();
  await page.waitForURL(/\/simulations\/fem-/, { timeout: 240000 });
  const simId = page.url().split('/').pop();
  console.log('simId', simId);

  /* ---------- 2) visualizador pronto -------------------------------------- */
  await page.waitForSelector('canvas', { timeout: 120000 });
  await page.waitForTimeout(16000); // malha + campos + gizmo assentados

  // Colapsa o cartao de descricao (libera o viewport e a barra do viewer)
  const caret = await page.evaluate(() => {
    const n = [...document.querySelectorAll('*')].find((x) => x.children.length === 0 && x.textContent.trim() === '▼');
    return n ? n.getBoundingClientRect() : null;
  });
  if (caret) { await page.mouse.click(caret.x + caret.width / 2, caret.y + caret.height / 2); await page.waitForTimeout(700); }

  // Campo = pressao (Turbo)
  await page.locator('button', { hasText: /^pressure$/ }).first().click();
  await page.waitForTimeout(1200);

  const canvasBox = await page.locator('canvas').first().boundingBox();
  const CX = canvasBox.x + canvasBox.width / 2;
  const CY = canvasBox.y + canvasBox.height / 2;
  console.log('canvas', JSON.stringify(canvasBox));

  const tlMax = await page.evaluate(() => {
    const el = [...document.querySelectorAll('input[type=range]')].find((i) => (i.getAttribute('aria-label') || '').startsWith('Posição na linha'));
    return el ? Number(el.max) : 50;
  });
  console.log('timeline max', tlMax);

  const T0 = Math.round(tlMax * 0.08);
  await setRange(page, 'timeline', T0);
  await page.waitForTimeout(1500);

  /* ---------- 3) coreografia ---------------------------------------------- */
  // P0 — assentamento
  await rec.shot(page);
  rec.hold(9);

  // P1 — orbita (arrasto real) + linha do tempo
  const P1 = 54, DX1 = 260, DY1 = -30;
  await page.mouse.move(CX, CY);
  await page.mouse.down();
  for (let i = 1; i <= P1; i += 1) {
    const t = i / P1;
    await page.mouse.move(CX + DX1 * t, CY + DY1 * t);
    await setRange(page, 'timeline', lerp(T0, tlMax * 0.4, easeInOut(clamp01(t))));
    // dolly lento de ~10 % (roda do mouse real) — o equivalente 3D do Ken Burns
    if (i % 18 === 0) await page.mouse.wheel(0, -30);
    await rec.shot(page);
  }
  await page.mouse.up();

  // P2a — liga o plano de corte (o botao fica sob o cartao de titulo do overlay,
  // entao o clique e disparado no proprio elemento, como faria o teclado)
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.innerText || '').trim() === 'CORTE');
    if (b) b.click();
  });
  await page.waitForTimeout(500);
  for (let i = 0; i < 4; i += 1) await rec.shot(page);

  // P2b — varredura do corte + orbita curta + tempo
  const P2 = 29, DX2 = 40;
  await page.mouse.move(CX, CY);
  await page.mouse.down();
  for (let i = 1; i <= P2; i += 1) {
    const t = i / P2;
    await page.mouse.move(CX + DX2 * t, CY);
    await setRange(page, 'clip', lerp(100, 18, easeInOut(t)));
    await setRange(page, 'timeline', lerp(tlMax * 0.4, tlMax * 0.64, t));
    await rec.shot(page);
  }
  await page.mouse.up();

  // P3 — corte reabrindo, orbita fecha ~124 graus, tempo ate o fim
  const P3 = 38, DX3 = 30;
  await page.mouse.move(CX, CY);
  await page.mouse.down();
  for (let i = 1; i <= P3; i += 1) {
    const t = i / P3;
    await page.mouse.move(CX + DX3 * t, CY);
    await setRange(page, 'clip', lerp(18, 65, easeInOut(t)));
    await setRange(page, 'timeline', lerp(tlMax * 0.64, tlMax, easeInOut(t)));
    await rec.shot(page);
  }
  await page.mouse.up();

  fs.writeFileSync('/frames/s3d_run.json', JSON.stringify({ simId, timeSteps: TIME_STEPS, totalTime: TOTAL_TIME, frames: rec.count }, null, 2));
  console.log('s3d frames =', rec.count);
  await browser.close();
})();
