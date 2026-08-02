/**
 * S3b — /solver com o preset do reservatorio GRONINGEN: a selecao acontece de
 * verdade (clique real no cartao da galeria) e os campos de GEOMETRIA sao
 * preenchidos automaticamente (35.800 x 46.300 x 219 m, geometria real
 * TNO/Zenodo 17232638). 120 frames @ 30 fps = 4,00 s.
 * Tecnica: laco deterministico de screenshots (sem recordVideo).
 */
const { chromium } = require('playwright-core');
const { makeRecorder, launch, scrollSweep, kenBurns, easeInOut } = require('./lib/capture');

const FRAMES = '/frames/s3b';
const BASE = process.env.FRONTEND || 'http://localhost:3000';
const SCROLLER = 'main.overflow-y-auto';

(async () => {
  const rec = makeRecorder(FRAMES);
  const { browser, ctx } = await launch(chromium, { deviceScaleFactor: 1.5 });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/solver`, { waitUntil: 'networkidle' });
  await page.waitForSelector('text=Configuração da Simulação');
  await page.waitForTimeout(2500);

  const card = page.locator('button', { hasText: 'Groningen' }).first();

  // 1) Estado inicial: "Personalizado", geometria livre (0,50 s)
  await rec.shot(page);
  rec.hold(14);

  // 2) Hover real sobre o cartao Groningen (0,40 s) — estado :hover do produto
  await card.hover();
  for (let i = 0; i < 12; i += 1) await rec.shot(page);

  // 3) Clique real: o cartao fica selecionado e o bloco de fonte/descricao surge
  await card.click();
  await page.waitForTimeout(120);
  for (let i = 0; i < 26; i += 1) {
    await rec.shot(page);
    if (i === 8) await page.waitForTimeout(150);
  }

  // 4) Rolagem suave ate GEOMETRIA/MATERIAL ja preenchidos
  const start = await page.evaluate((s) => document.querySelector(s).scrollTop, SCROLLER);
  const box = await page.getByText('Geometria', { exact: true }).first().boundingBox();
  const target = start + box.y - 96;
  console.log('scroll', start, '->', target);
  await scrollSweep(page, rec, { selector: SCROLLER, from: start, to: target, frames: 43 });

  // 5) Ken Burns curto sobre os campos preenchidos (0,80 s)
  const KB = 24;
  for (let i = 0; i < KB; i += 1) {
    const z = 1 + 0.05 * easeInOut(i / (KB - 1));
    await rec.shot(page, { clip: kenBurns(z, 0, 0.15) });
  }

  console.log('s3b frames =', rec.count);
  await browser.close();
})();
