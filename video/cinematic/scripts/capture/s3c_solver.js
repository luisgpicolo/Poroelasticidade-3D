/**
 * S3c — "solver": preset de reservatório real (Volve) selecionado de verdade,
 * rolagem suave pelas propriedades (geometria, rocha, fluido, elemento,
 * parâmetros, condições de contorno) até o botão Run, e a EXECUÇÃO REAL.
 *
 * 186 quadros a 30 fps (180 consumidos pela cena + 6 de sobra para o corte).
 *
 *   f000-011  repouso com o preset já selecionado
 *   f012-117  rolagem suave pela configuração (geometria, rocha, fluido,
 *             elemento, parâmetros, condições de contorno) até o botão Run
 *   f118-133  repouso sobre o botão
 *   f134-151  subida até o painel "Simulation Status"
 *   f152-159  respiro com o painel em STANDBY
 *   f160-185  a execução, capturada a toda e reamostrada em intervalos
 *             regulares (nada é removido do meio; o tempo todo é comprimido ou
 *             esticado para caber nos quadros reservados)
 *
 * A rota analítica devolve o resultado do servidor em ~2,5 s e o app navega
 * sozinho para a página de resultado: sobra UM estado filmável do painel
 * ("Computing on server", STEP 0/N). Por isso o orçamento de quadros da
 * execução é curto — o desfecho é o corte para o plano `d`, que é a própria
 * página de resultado desta execução.
 *
 * ROTA DE CÁLCULO. `COMPUTE=auto` (padrão) tenta o modo "External FEM API"
 * (FEniCSx no worker) e aceita a recusa do app quando o serviço não responde.
 * `COMPUTE=hosted` nem tenta: é o que este shot usa com um PRESET REAL.
 *
 * Medido em 22/09/2026 contra o serviço FEM reconstruído (saudável, uptime
 * novo): o worker FEniCSx roda um bloco Taylor-Hood, mas RECUSA qualquer
 * preset de reservatório real — `POST /api/v1/solver/run` com `structure`
 * devolve HTTP 422 "Structural reservoir FEM meshing is not implemented"
 * (backend/solver/consolidation.py, validate_fem_payload). Como todo item de
 * RESERVOIR_EXAMPLES carrega `structure`, preset real e rota FEM são
 * mutuamente exclusivos hoje. Este shot escolhe o preset real (Volve) e, por
 * consequência, a rota analítica — e a legenda da cena NÃO menciona FEniCSx.
 * O modo realmente usado é gravado em `_meta.json` e em `_run.json`.
 *
 * Reprodução exata do footage em uso:
 *   BASE=http://localhost:3000 COMPUTE=hosted TIME_STEPS=100 node scripts/capture/s3c_solver.js
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const {
  BASE, FRAME_ROOT, launch, prepare, makeRecorder, makeRawRecorder,
  appendResampled, scrollSweep, encode,
} = require('./lib');

const SHOT = 's3c_solver';
const FRAMES = Number(process.env.FRAMES || 186);
const PRESET = process.env.PRESET || 'Volve (real geometry) · Norway';
/**
 * 400 passos: é o que dá resolução útil à barra de progresso e ao console de
 * log — com 40 passos a rota analítica termina em ~2 s e não há progresso para
 * filmar. O número aparece em tela, no campo "Time steps". Se a execução durar
 * mais que os quadros reservados, o excedente é comprimido por reamostragem
 * (nada é cortado do meio).
 */
const TIME_STEPS = process.env.TIME_STEPS || '400';
/** Orçamento para a rota FEM antes de desistir (o BRIEF dá 4 minutos). */
const FEM_BUDGET_MS = 4 * 60 * 1000;

const CONFIG_SCROLLER = 'div.glass.overflow-y-auto';
/** 'auto' = tenta o FEM externo; 'hosted' = fica na rota analítica de propósito. */
const COMPUTE = process.env.COMPUTE || 'auto';

(async () => {
  const rec = makeRecorder(SHOT);
  const { browser, ctx } = await launch(chromium);
  const page = await ctx.newPage();

  await page.goto(`${BASE}/solver`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('text=Simulation Configuration', { timeout: 90000 });
  await page.waitForTimeout(9000);
  await prepare(page);

  /* ── rota de cálculo: tenta FEM externo, aceita a recusa do app ───────── */
  let computeMode = 'hosted';
  try {
    if (COMPUTE !== 'auto') throw new Error('COMPUTE=' + COMPUTE + ': rota analítica escolhida (preset real)');
    await page.getByRole('button', { name: /^Compute mode/ }).click();
    await page.waitForTimeout(600);
    await page.locator('[role=dialog][aria-label="Compute mode"] input[type=radio]').nth(1).click();
    for (let i = 0; i < 10; i += 1) {
      await page.waitForTimeout(800);
      const bar = await page.evaluate(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /^COMPUTE|^CHECKING/.test(x.innerText));
        return b ? b.innerText.trim() : '';
      });
      if (/EXTERNAL FEM/.test(bar)) { computeMode = 'external-fem'; break; }
      const refused = await page.evaluate(() => /UNAVAILABLE/.test(document.body.innerText));
      if (refused) break;
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
  } catch (err) {
    console.log('troca de modo não concluída:', String(err).slice(0, 120));
  }
  console.log('compute mode =', computeMode);

  /* ── preset real ─────────────────────────────────────────────────────── */
  await page.locator(`[aria-label="${PRESET}"]`).click();
  await page.waitForTimeout(3000);

  const tsInput = page.locator('label:has-text("Time steps")').locator('xpath=following::input[1]').first();
  await tsInput.scrollIntoViewIfNeeded();
  await tsInput.fill(TIME_STEPS);
  await tsInput.blur();
  await page.waitForTimeout(600);

  const geometry = await page.evaluate(() => {
    const t = document.body.innerText;
    const inputs = [...document.querySelectorAll('input[type=text]')].map((i) => i.value);
    return {
      selected: (t.match(/Selected:\s*([^\n]*)/) || [])[1],
      length: inputs[0], width: inputs[1], height: inputs[2],
      footprint: (t.match(/Footprint envelope\s*\n([^\n]*)/) || [])[1],
      relief: (t.match(/Top relief\s*\n([^\n]*)/) || [])[1],
      cells: (t.match(/Active map cells\s*\n([^\n]*)/) || [])[1],
      rock: (t.match(/E = [^\n]*/) || [])[0],
      fluid: (t.match(/μ = [^\n]*/) || [])[0],
      estimate: (t.match(/Estimated[^\n]*/) || [])[0],
    };
  });
  console.log('geometria em tela', JSON.stringify(geometry));

  // volta ao topo da configuração para começar a rolagem
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el) el.scrollTop = 0;
  }, CONFIG_SCROLLER);
  await page.waitForTimeout(1500);

  /* ── f000-011 · repouso ──────────────────────────────────────────────── */
  await rec.shot(page);
  rec.hold(11);

  /* ── f012-117 · rolagem suave até o botão Run ────────────────────────── */
  const target = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return 0;
    const run = [...el.querySelectorAll('button')].find((b) => /Run Simulation/.test(b.innerText));
    if (!run) return el.scrollHeight - el.clientHeight;
    const delta = run.getBoundingClientRect().top - el.getBoundingClientRect().top;
    return Math.min(el.scrollHeight - el.clientHeight, el.scrollTop + delta - 620);
  }, CONFIG_SCROLLER);
  console.log('rolagem 0 ->', target);
  await scrollSweep(page, rec, { selector: CONFIG_SCROLLER, from: 0, to: target, frames: 106 });

  /* ── f118-133 · repouso sobre o botão ────────────────────────────────── */
  await rec.shot(page);
  rec.hold(15);

  /* ── f134-151 · subida para a bancada de instrumentos ────────────────── */
  // A subida vem ANTES do clique de propósito: durante a execução cada
  // screenshot custa ~1 s (a interface está ocupada com o polling e o console),
  // então qualquer movimento de câmera depois do clique comeria a execução
  // inteira. O clique acontece com o painel de status já enquadrado.
  const statusBox = await page.getByText('Simulation Status', { exact: true }).first().boundingBox();
  const statusTop = await page.evaluate(
    ([sel, top]) => {
      const el = document.querySelector(sel);
      if (!el || top === null) return 0;
      return Math.max(0, Math.min(el.scrollHeight - el.clientHeight, el.scrollTop + top - el.getBoundingClientRect().top - 90));
    },
    [CONFIG_SCROLLER, statusBox ? statusBox.y : null],
  );
  console.log('sobe para o status em', statusTop);
  await scrollSweep(page, rec, { selector: CONFIG_SCROLLER, from: target, to: statusTop, frames: 18 });

  /* ── f152-159 · respiro com o painel em STANDBY ──────────────────────── */
  await rec.shot(page);
  rec.hold(7);

  /* ── f160-185 · execução, capturada a toda e reamostrada ─────────────── */
  const raw = makeRawRecorder(SHOT);
  const t0 = Date.now();
  // clique real no botão (fora do enquadramento, como um atalho de teclado)
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => /Run Simulation/.test(x.innerText));
    if (b) b.click();
  });

  let finished = false;
  let redirected = false;
  while (Date.now() - t0 < FEM_BUDGET_MS) {
    // O estado é lido ANTES do quadro: assim nenhum quadro da página de
    // resultado (para onde o app redireciona sozinho) entra neste plano.
    let state;
    try {
      state = await page.evaluate(() => ({
        url: location.pathname,
        done: /PROGRESS\s*\n?\s*100\s*%/.test(document.body.innerText) || /Redirecting/i.test(document.body.innerText),
      }));
    } catch {
      redirected = true;
      break;
    }
    if (/\/simulations\//.test(state.url)) { redirected = true; break; }
    let file;
    try {
      file = await raw.shot(page);
    } catch {
      redirected = true;
      break;
    }
    // A navegação pode acontecer ENTRE a leitura do estado e o obturador: o
    // quadro já é a página de resultado em "LOADING MESH". Ele não pertence a
    // este plano — é descartado, e o laço termina.
    const after = await page.evaluate(() => location.pathname).catch(() => '/simulations/');
    if (/\/simulations\//.test(after)) {
      try { fs.unlinkSync(file); } catch { /* já removido */ }
      redirected = true;
      break;
    }
    if (state.done) { finished = true; }
    if (finished && raw.count > 24) break;
  }
  const elapsed = (Date.now() - t0) / 1000;
  console.log('execução', elapsed.toFixed(1), 's · quadros crus', raw.count, '· redirecionou', redirected);

  const speedup = appendResampled(rec, raw, FRAMES - rec.count);
  console.log('time-lapse', speedup.toFixed(2), 'x');

  // Espera o redirecionamento para guardar o id da simulação que o S3d abre.
  let simUrl = page.url();
  if (!/\/simulations\//.test(simUrl)) {
    try {
      await page.waitForURL(/\/simulations\//, { timeout: 120000 });
      simUrl = page.url();
    } catch { /* sem redirecionamento: o S3d usa o id salvo no storage */ }
  }
  const simId = simUrl.split('/').pop();
  console.log('simulação', simId);

  fs.writeFileSync(
    path.join(FRAME_ROOT, '_run.json'),
    JSON.stringify({ base: BASE, computeMode, simId, simUrl, geometry, timeSteps: TIME_STEPS, elapsed, speedup }, null, 2),
  );
  fs.writeFileSync(
    path.join(FRAME_ROOT, '_run_state.json'),
    JSON.stringify(await ctx.storageState()),
  );
  fs.writeFileSync(
    `${rec.dir}/_meta.json`,
    JSON.stringify({ base: BASE, frames: rec.count, computeMode, geometry, elapsed, speedup, simId }, null, 2),
  );

  console.log(`${SHOT} frames =`, rec.count);
  await browser.close();
  encode(SHOT, FRAMES);
})();
