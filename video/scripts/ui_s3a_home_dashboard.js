/**
 * S3a — "A plataforma": home (rolagem suave) -> corte seco -> /dashboard.
 * 120 frames @ 30 fps = 4,00 s. Technique: deterministic screenshot loop
 * (no recordVideo) so the scroll speed is exactly the easing curve we choose.
 * Captured at deviceScaleFactor 1.5 and downscaled to 1920x1080 by ffmpeg
 * (supersampling => crisp type, and it lets the Ken Burns crop stay sharp).
 */
const { chromium } = require('playwright-core');
const { makeRecorder, launch, scrollSweep, kenBurns, easeInOut } = require('./lib/capture');

const FRAMES = '/frames/s3a';
const BASE = process.env.FRONTEND || 'http://localhost:3000';
const HOME_SCROLLER = 'div.h-full.overflow-y-auto';

(async () => {
  const rec = makeRecorder(FRAMES);
  const { browser, ctx } = await launch(chromium, { deviceScaleFactor: 1.5 });
  const page = await ctx.newPage();

  // ---- Home -------------------------------------------------------------
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('text=Poroelasticidade 3D');
  await page.waitForTimeout(2500); // fonts + status bar settle

  await rec.shot(page);
  rec.hold(11); // 0,40 s de respiro no herói

  await scrollSweep(page, rec, { selector: HOME_SCROLLER, from: 0, to: 620, frames: 63 });
  rec.hold(9); // 0,30 s no fim da rolagem

  // ---- Corte seco para o dashboard --------------------------------------
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle' });
  await page.waitForSelector('text=TOTAL DE SIMULAÇÕES');
  await page.waitForTimeout(2500);

  // Ken Burns 1,000 -> 1,045 (<= 6 %), enquadrando os cartões de métrica.
  const KB = 36;
  for (let i = 0; i < KB; i += 1) {
    const z = 1 + 0.045 * easeInOut(i / (KB - 1));
    await rec.shot(page, { clip: kenBurns(z, 0, 0) });
  }

  console.log('s3a frames =', rec.count);
  await browser.close();
})();
