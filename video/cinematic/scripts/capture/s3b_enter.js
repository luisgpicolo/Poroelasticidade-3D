/**
 * S3b — "enter": clique real em "Enter the platform" e a transição de rota
 * até o painel. Nada é simulado: a navegação é a do próprio Next.js.
 *
 * 96 quadros a 30 fps (90 consumidos pela cena + 6 de sobra para o corte).
 *
 *   f000-011  herói em repouso, botão em foco visual
 *   f012      clique em "Enter the platform"
 *   f012-095  transição de rota + painel assentando (métricas, histórico, status)
 *
 * BASE: este é o ÚNICO shot da cena capturado no build de produção
 * (`BASE=http://127.0.0.1:4310`) e não em :3000. Em :3000 a rota /dashboard cai
 * em "Page Content crashed": `RecentSimulations` faz `capitalize(sim.geometry_type)`
 * e as execuções servidas pelo backend FEM (`/api/v1/solver/list`, agregadas em
 * `/api/v1/simulations`) não trazem `geometry_type`. É a mesma build do HEAD;
 * muda só a lista de simulações que a página recebe.
 *
 *   BASE=http://127.0.0.1:4310 node scripts/capture/s3b_enter.js
 */
const fs = require('fs');
const { chromium } = require('playwright');
const { BASE, launch, prepare, makeRecorder, encode } = require('./lib');

const SHOT = 's3b_enter';
const FRAMES = Number(process.env.FRAMES || 96);

(async () => {
  const rec = makeRecorder(SHOT);
  const { browser, ctx } = await launch(chromium);
  const page = await ctx.newPage();

  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('text=Enter the platform', { timeout: 90000 });
  await page.waitForTimeout(12000);
  await prepare(page);

  // O mouse sobre o botão traz a barra superior e a coluna de modos para dentro
  // do quadro — é o estado real de quem está prestes a entrar.
  const cta = page.locator('a', { hasText: 'Enter the platform' }).first();
  await cta.hover();
  await page.waitForTimeout(1200);

  /* ── f000-011 · repouso ──────────────────────────────────────────────── */
  await rec.shot(page);
  rec.hold(11);

  /* ── f012-095 · clique e transição real até o painel ─────────────────── */
  await cta.click({ noWaitAfter: true });
  const REST = FRAMES - rec.count;
  for (let i = 0; i < REST; i += 1) await rec.shot(page);

  const state = await page.evaluate(() => {
    const t = document.body.innerText;
    return {
      url: location.pathname,
      total: (t.match(/TOTAL SIMULATIONS\s*\n\s*(\d+)/) || [])[1],
      completed: (t.match(/COMPLETED\s*\n\s*(\d+)/) || [])[1],
      api: (t.match(/API Status\s*\n([^\n]*)/) || [])[1],
    };
  });
  console.log('estado final', JSON.stringify(state));
  fs.writeFileSync(`${rec.dir}/_meta.json`, JSON.stringify({ base: BASE, frames: rec.count, state }, null, 2));

  console.log(`${SHOT} frames =`, rec.count);
  await browser.close();
  encode(SHOT, FRAMES);
})();
