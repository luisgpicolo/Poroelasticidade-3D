/**
 * S3c — execucao REAL de uma simulacao FEM no worker FEniCSx.
 *
 * Fluxo real do produto: /solver -> preset Groningen -> "Executar Simulacao"
 * -> POST http://localhost:8000/api/v1/solver/run -> Celery -> worker DOLFINx
 * (BiotSolver, Taylor-Hood P2-P1, Euler implicito) -> polling de /solver/status
 * alimentando a barra de progresso e o console de log -> redirecionamento
 * automatico para /simulations/{id}.
 *
 * Tecnica: gravacao NATIVA de video do Playwright (recordVideo), porque a
 * barra de progresso e o log sao eventos de tempo real — um laco de
 * screenshots amostraria poucos estados. O clipe e depois recortado e
 * acelerado com setpts no ffmpeg; o fator vai em frames/s3c_run.json e no
 * relatorio (a execucao inteira e capturada, nada e cortado do meio).
 *
 * Escreve tambem frames/s3c_state.json (storageState) para o S3d reabrir a
 * MESMA simulacao (o resultado vive no localStorage do contexto).
 */
const fs = require('fs');
const { chromium } = require('playwright-core');

const OUT = '/frames';
const VIDEO_DIR = `${OUT}/s3c_video`;
const BASE = process.env.FRONTEND || 'http://localhost:3000';
const SCROLLER = 'main.overflow-y-auto';
const TIME_STEPS = '200'; // passos reais do solver: log e barra com resolucao util

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

(async () => {
  fs.rmSync(VIDEO_DIR, { recursive: true, force: true });
  fs.mkdirSync(VIDEO_DIR, { recursive: true });

  const browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--force-color-profile=srgb'],
  });
  const ctx = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    recordVideo: { dir: VIDEO_DIR, size: { width: 1920, height: 1080 } },
  });
  // Modo de implantacao "Local (Docker)" — mesma opcao do painel Settings:
  // faz o navegador falar direto com o backend FastAPI (solver real).
  await ctx.addInitScript(() => localStorage.setItem('poro3d_deployment_mode', 'local'));
  ctx.setDefaultTimeout(180000);

  const page = await ctx.newPage();
  const T0 = Date.now(); // referencia da linha do tempo do video
  const at = () => (Date.now() - T0) / 1000;

  await page.goto(`${BASE}/solver`, { waitUntil: 'networkidle' });
  await page.waitForSelector('text=Configuração da Simulação');
  await page.waitForTimeout(3000);

  await page.locator('button', { hasText: 'Groningen' }).first().click();
  await page.waitForTimeout(400);

  const tsInput = page.locator('label:has-text("Time steps")').locator('xpath=following::input[1]').first();
  await tsInput.scrollIntoViewIfNeeded();
  await tsInput.fill(TIME_STEPS);
  await page.waitForTimeout(300);

  const run = page.locator('button', { hasText: 'Executar Simulação' }).first();
  await run.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1400);

  const tClick = at();
  await run.click();

  // Sobe para a bancada de instrumentos (progresso + leituras + console)
  const from = await page.evaluate((s) => document.querySelector(s).scrollTop, SCROLLER);
  for (let i = 0; i <= 18; i += 1) {
    const y = from * (1 - easeInOut(i / 18));
    await page.evaluate(([s, top]) => { document.querySelector(s).scrollTop = top; }, [SCROLLER, y]);
    await page.waitForTimeout(22);
  }

  // Aguarda a conclusao real (o app redireciona 1,5 s depois de carregar os resultados)
  let tDone = null;
  for (let i = 0; i < 400; i += 1) {
    let done = false;
    try {
      done = await page.evaluate(() => /Redirecionando para o painel/.test(document.body.innerText));
    } catch { break; } // navegou
    if (done) { tDone = at(); break; }
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(700);
  const tEnd = at();

  const simId = await page.evaluate(() => {
    const k = Object.keys(localStorage).filter((x) => x.startsWith('poro3d_sim_fem-'));
    k.sort();
    return k.length ? k[k.length - 1].replace('poro3d_sim_', '') : null;
  });

  fs.writeFileSync(`${OUT}/s3c_state.json`, JSON.stringify(await ctx.storageState()));
  fs.writeFileSync(`${OUT}/s3c_run.json`, JSON.stringify({ tClick, tDone, tEnd, simId, timeSteps: TIME_STEPS }, null, 2));
  console.log('tClick', tClick, 'tDone', tDone, 'tEnd', tEnd, 'simId', simId);

  const video = page.video();
  await ctx.close(); // finaliza o webm
  console.log('video', await video.path());
  await browser.close();
})();
