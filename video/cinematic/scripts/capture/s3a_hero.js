/**
 * S3a — "hero": a malha real do reservatório girando devagar e a seta trocando
 * para o próximo campo, com o readout (footprint / top relief / mean thickness /
 * active cells) visível o tempo todo.
 *
 * 156 quadros a 30 fps (150 consumidos pela cena + 6 de sobra para o corte).
 *
 *   f000-005  assentamento (hold)
 *   f006-099  arrasto sintético no canvas: rotação lenta com easing cúbico
 *   f100-105  repouso
 *   f106      clique real na seta "Next reservoir field"
 *   f106-155  troca do campo e assentamento, readout atualizando
 *
 * A página é rolada para 120 px antes do primeiro quadro. Medido nesta build:
 * a malha do herói encolhe conforme a rolagem avança (a 280 px ela mede ~190 px
 * de altura; a 120 px, ~306 px) e a barra superior entra no quadro. A 120 px a
 * malha é grande o bastante para o recorte 1:1 continuar legível no celular, e
 * título, botão e seta seguem no mesmo enquadramento. O readout de rodapé
 * (footprint · relevo · espessura · células) fica abaixo da dobra nesta
 * posição — ele não é citado por nenhuma legenda da cena.
 */
const fs = require('fs');
const { chromium } = require('playwright');
const { BASE, launch, prepare, makeRecorder, encode, easeInOut, clamp01, lerp } = require('./lib');

const SHOT = 's3a_hero';
const FRAMES = Number(process.env.FRAMES || 156);
const SCROLLER = 'main.overflow-y-auto';
const SCROLL_Y = 120;

(async () => {
  const rec = makeRecorder(SHOT);
  const { browser, ctx } = await launch(chromium);
  const page = await ctx.newPage();

  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('text=Enter the platform', { timeout: 90000 });
  await page.waitForTimeout(12000); // fontes, malha e readout assentados
  await prepare(page);

  await page.evaluate(
    ([sel, y]) => {
      const el = document.querySelector(sel);
      if (el) el.scrollTop = y;
    },
    [SCROLLER, SCROLL_Y],
  );
  await page.waitForTimeout(2000);

  const box = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  if (!box) throw new Error('canvas do herói não encontrado');
  // A malha ocupa a metade direita do quadro; o centro do arrasto é o seu
  // centroide aparente nesta rolagem (medido na interface corrigida: a malha
  // ocupa x 950–1640, y 244–550 com SCROLL_Y = 120).
  const CX = 1295;
  const CY = 397;
  console.log('canvas', JSON.stringify(box), 'drag em', CX, CY);

  const readout = await page.evaluate(() => {
    const t = document.body.innerText;
    const grab = (k) => (t.match(new RegExp(k + '\\s*\\n([^\\n]*)\\n([^\\n]*)', 'i')) || []).slice(1).join(' ');
    return {
      field: (t.match(/REAL GRID\s*\n([^\n]*)/) || [])[1],
      footprint: grab('FOOTPRINT'),
      relief: grab('TOP RELIEF'),
      thickness: grab('MEAN THICKNESS'),
      cells: grab('ACTIVE CELLS'),
    };
  });
  console.log('readout inicial', JSON.stringify(readout));

  /* ── f000-005 · assentamento ─────────────────────────────────────────── */
  await rec.shot(page);
  rec.hold(5);

  /* ── f006-099 · arrasto sintético: rotação lenta ─────────────────────── */
  const SPIN = 94;
  const DX = 330; // ~1/3 de volta, devagar
  const DY = -26;
  await page.mouse.move(CX, CY);
  await page.waitForTimeout(150);
  await page.mouse.down();
  for (let i = 1; i <= SPIN; i += 1) {
    const t = easeInOut(clamp01(i / SPIN));
    await page.mouse.move(CX + DX * t, CY + DY * t);
    await rec.shot(page);
  }
  await page.mouse.up();

  /* ── f100-105 · repouso ──────────────────────────────────────────────── */
  await rec.shot(page);
  rec.hold(4);

  /* ── f106-155 · troca de reservatório pela seta ──────────────────────── */
  await page.locator('[aria-label="Next reservoir field"]').click();
  const REST = FRAMES - rec.count;
  for (let i = 0; i < REST; i += 1) await rec.shot(page);

  const readoutAfter = await page.evaluate(() => {
    const t = document.body.innerText;
    const grab = (k) => (t.match(new RegExp(k + '\\s*\\n([^\\n]*)\\n([^\\n]*)', 'i')) || []).slice(1).join(' ');
    return {
      field: (t.match(/REAL GRID\s*\n([^\n]*)/) || [])[1],
      footprint: grab('FOOTPRINT'),
      relief: grab('TOP RELIEF'),
    };
  });
  console.log('readout final', JSON.stringify(readoutAfter));
  fs.writeFileSync(
    `${rec.dir}/_meta.json`,
    JSON.stringify({ base: BASE, frames: rec.count, readout, readoutAfter }, null, 2),
  );

  console.log(`${SHOT} frames =`, rec.count);
  await browser.close();
  encode(SHOT, FRAMES);
  // silencia avisos de lint sobre `lerp` não usado neste shot
  void lerp;
})();
