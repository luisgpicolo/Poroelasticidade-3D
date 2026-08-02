/**
 * S7c — MLflow + Dagster, um clipe com corte interno.
 *
 *  0,00-1,50 s  MLflow: experimento `fem_model_comparison` -> clique real no run
 *               `evaluate_all_models` -> rolagem ate o painel Metrics (sao as
 *               metricas que sustentam os numeros da cena S6: *_aggregate_rel_l2
 *               por modelo).
 *  1,50-3,00 s  corte seco -> Dagster: grafo de assets do job `full_ml_pipeline`
 *               (bypassCSP obrigatorio: o app quebra sem ele no Playwright).
 *
 * O experimento e o run sao resolvidos em tempo de execucao pela API do MLflow
 * (nada de id fixo) e o job do Dagster pelo link real da lista de jobs.
 * 90 quadros @ 30 fps = 3,00 s.
 */
const fs = require('fs');
const { chromium } = require('playwright-core');
const { makeRecorder, launch, kenBurns, easeInOut } = require('./lib/capture');

const FRAMES = '/frames/s7c';
const MLFLOW = process.env.MLFLOW || 'http://localhost:5000';
const DAGSTER = process.env.DAGSTER || 'http://localhost:3002';
const EXPERIMENT = process.env.MLFLOW_EXPERIMENT || 'fem_model_comparison';

const api = async (path, body) => {
  const r = await fetch(`${MLFLOW}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return r.json();
};

(async () => {
  // --- resolve experimento + run com metricas ------------------------------
  const exps = await api('/api/2.0/mlflow/experiments/search', { max_results: 200 });
  const exp = (exps.experiments || []).find((e) => e.name === EXPERIMENT);
  if (!exp) throw new Error(`experimento ${EXPERIMENT} nao encontrado no MLflow`);
  const runs = await api('/api/2.0/mlflow/runs/search', { experiment_ids: [exp.experiment_id], max_results: 20 });
  const best = (runs.runs || [])
    .filter((r) => r.info.status === 'FINISHED')
    .sort((a, b) => (b.data.metrics || []).length - (a.data.metrics || []).length)[0];
  const runId = best.info.run_id;
  const metrics = (best.data.metrics || []).map((m) => `${m.key}=${m.value}`);
  console.log('mlflow exp', exp.experiment_id, exp.name, '| run', runId, '|', metrics.length, 'metricas');
  fs.writeFileSync('/frames/s7c_mlflow.json', JSON.stringify({ experiment: exp.name, experiment_id: exp.experiment_id, run_id: runId, run_name: best.info.run_name, metrics }, null, 2));

  const rec = makeRecorder(FRAMES);
  const { browser, ctx } = await launch(chromium, { deviceScaleFactor: 1.5, bypassCSP: true, locale: 'en-US' });
  const page = await ctx.newPage();

  /* ---------- A) MLflow (45 quadros) --------------------------------------- */
  await page.goto(`${MLFLOW}/#/experiments/${exp.experiment_id}`, { waitUntil: 'networkidle' });
  await page.waitForSelector(`text=${EXPERIMENT}`, { timeout: 60000 });
  await page.waitForTimeout(7000);

  await rec.shot(page);
  rec.hold(11); // 0,40 s na lista de runs do experimento

  await page.locator(`a[href*="${runId}"]`).first().click();
  await page.waitForTimeout(1200);
  for (let i = 0; i < 10; i += 1) { await rec.shot(page); if (i === 2) await page.waitForTimeout(1800); }

  // rolagem suave ate o painel de metricas (roda do mouse sobre o conteudo)
  await page.mouse.move(1300, 700);
  for (let i = 0; i < 12; i += 1) {
    await page.mouse.wheel(0, 78);
    await page.waitForTimeout(45);
    await rec.shot(page);
  }

  // zoom lento ancorado a esquerda (nao corta os rotulos das metricas)
  const KA = 11;
  for (let i = 0; i < KA; i += 1) {
    const z = 1 + 0.04 * easeInOut(i / (KA - 1));
    await rec.shot(page, { clip: kenBurns(z, 0, 0.5) });
  }

  /* ---------- B) corte seco -> Dagster (45 quadros) ------------------------ */
  await page.goto(`${DAGSTER}/overview/jobs`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(6000);
  const jobHref = await page.evaluate(() => {
    const a = [...document.querySelectorAll('a')].find((x) => /jobs\/full_ml_pipeline$/.test(x.getAttribute('href') || ''));
    return a ? a.getAttribute('href') : null;
  });
  console.log('dagster job', jobHref);
  await page.goto(`${DAGSTER}${jobHref}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(13000);

  // Devolve a tela ao grafo: recolhe a navegacao e estreita o painel Info
  // arrastando o divisor (interacoes reais do proprio Dagster). Sem isso os
  // nos `validation` e `analysis` ficam escondidos atras do painel.
  await page.getByText('Hide navigation', { exact: true }).first().click().catch(() => {});
  await page.waitForTimeout(900);
  await page.mouse.move(1085, 600);
  await page.mouse.down();
  await page.mouse.move(1500, 600, { steps: 12 });
  await page.mouse.move(1700, 600, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(1600);

  await rec.shot(page);
  rec.hold(9); // 0,33 s no grafo inteiro (training_data -> surrogate_models -> validation/analysis)

  // dolly lento no grafo (roda do mouse sobre o canvas)
  await page.mouse.move(760, 340);
  for (let i = 0; i < 14; i += 1) {
    if (i % 5 === 0) await page.mouse.wheel(0, -35);
    await page.waitForTimeout(55);
    await rec.shot(page);
  }

  const KB = 21;
  for (let i = 0; i < KB; i += 1) {
    const z = 1 + 0.045 * easeInOut(i / (KB - 1));
    await rec.shot(page, { clip: kenBurns(z, 0.4, 0.22) });
  }

  console.log('s7c frames =', rec.count);
  await browser.close();
})();
