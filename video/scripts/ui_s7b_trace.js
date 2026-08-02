/**
 * S7b — Grafana Explore -> Tempo: o trace ponta a ponta API -> worker.
 *
 * OBSERVACAO DE HONESTIDADE: o trace citado no roteiro
 * (e0c5b352baebc624ac5649c2589cd8af, 3,84 s) foi coletado em outra sessao e
 * NAO existe mais no Tempo desta pilha (GET /api/traces/... -> 404; o bloco
 * local expirou). Em vez de encenar uma tela, o clipe abre um trace REAL e
 * vivo: o da execucao filmada na cena S3c (POST /api/v1/solver/run ->
 * Celery -> worker FEniCSx). O id e resolvido em tempo de execucao pela API de
 * busca do Tempo (o mais recente com >= 2 servicos), e impresso no log para
 * que a legenda da cena use a duracao verdadeira.
 *
 * 120 quadros @ 30 fps = 4,00 s. Contexto com bypassCSP + locale en-US
 * (o bootstrap do Grafana quebra com pt-BR neste build).
 */
const fs = require('fs');
const { chromium } = require('playwright-core');
const { makeRecorder, launch, scrollSweep, kenBurns, easeInOut } = require('./lib/capture');

const FRAMES = '/frames/s7b';
const GRAFANA = process.env.GRAFANA || 'http://localhost:3001';
const TEMPO = process.env.TEMPO || 'http://localhost:3200';
const PREFERRED = process.env.TRACE_ID || '';

const exploreUrl = (traceId) => {
  const panes = {
    a: {
      datasource: 'tempo',
      queries: [{ refId: 'A', datasource: { type: 'tempo', uid: 'tempo' }, queryType: 'traceql', query: traceId, limit: 20, tableType: 'traces' }],
      range: { from: 'now-6h', to: 'now' },
    },
  };
  return `${GRAFANA}/explore?schemaVersion=1&panes=${encodeURIComponent(JSON.stringify(panes))}&orgId=1`;
};

/** Maior contenedor rolavel da pagina (o Explore rola por dentro, nao pela janela). */
const findScroller = (page) => page.evaluate(() => {
  document.querySelectorAll('[data-vid-scroller]').forEach((el) => el.removeAttribute('data-vid-scroller'));
  let best = null;
  let bestEl = null;
  document.querySelectorAll('*').forEach((el) => {
    const over = el.scrollHeight - el.clientHeight;
    if (over > 60 && el.clientHeight > 300 && (!best || over > best.over)) {
      best = { over, ch: el.clientHeight, sh: el.scrollHeight, cls: (el.className || '').toString().slice(0, 50) };
      bestEl = el;
    }
  });
  if (bestEl) bestEl.setAttribute('data-vid-scroller', '1');
  return best;
});

(async () => {
  // --- resolve um trace real e vivo ---------------------------------------
  // Preferencia: o trace da execucao filmada na S3c (casamento pelo instante de
  // inicio, que e o proprio sufixo do sim id `fem-<epoch_ms>`).
  // janela explicita: sem ela o Tempo so devolve o que ainda esta no ingester
  const now = Math.floor(Date.now() / 1000);
  const res = await fetch(`${TEMPO}/api/search?limit=50&start=${now - 6 * 3600}&end=${now}`).then((r) => r.json());
  const live = (res.traces || []).filter((t) => t.durationMs > 0);
  let traceId = PREFERRED;
  if (traceId) {
    const ok = await fetch(`${TEMPO}/api/traces/${traceId}`).then((r) => r.status === 200).catch(() => false);
    if (!ok) { console.log('AVISO: TRACE_ID ausente do Tempo — caindo para o trace da S3c'); traceId = ''; }
  }
  if (!traceId) {
    try {
      const s3c = JSON.parse(fs.readFileSync('/frames/s3c_run.json', 'utf8'));
      const ms = Number(String(s3c.simId).replace('fem-', ''));
      const hit = live.find((t) => Math.abs(Number(t.startTimeUnixNano) / 1e6 - ms) < 3000);
      if (hit) { traceId = hit.traceID; console.log('trace casado com a execucao da S3c', s3c.simId); }
    } catch { /* sem S3c ainda */ }
  }
  if (!traceId) traceId = live[0] && live[0].traceID;
  const meta = live.find((t) => t.traceID === traceId) || {};
  console.log('trace', traceId, '|', meta.rootServiceName, meta.rootTraceName, '| durationMs =', meta.durationMs);
  fs.writeFileSync('/frames/s7b_trace.json', JSON.stringify(meta, null, 2));

  const rec = makeRecorder(FRAMES);
  const { browser, ctx } = await launch(chromium, { deviceScaleFactor: 1.5, bypassCSP: true, locale: 'en-US' });
  const page = await ctx.newPage();

  // Login (admin/admin, credenciais de desenvolvimento da propria pilha).
  // A tela "Update your password" e apenas dispensada com "Skip" — nenhuma
  // configuracao de conta e alterada.
  await page.goto(`${GRAFANA}/login`, { waitUntil: 'networkidle' });
  await page.fill('input[name=user]', 'admin');
  await page.fill('input[name=password]', 'admin');
  await page.click('button[type=submit]');
  await page.waitForTimeout(3500);
  const skip = page.getByText('Skip', { exact: true }).first();
  if (await skip.count()) { await skip.click().catch(() => {}); await page.waitForTimeout(2500); }

  await page.goto(exploreUrl(traceId), { waitUntil: 'networkidle' });
  await page.waitForSelector('text=Trace ID', { timeout: 90000 });
  await page.waitForTimeout(6000);

  // Recolhe o menu lateral do Grafana (botao real) — devolve largura ao trace
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => /close menu|dock menu|undock menu/i.test(x.getAttribute('aria-label') || ''));
    if (b) b.click();
  });
  await page.waitForTimeout(1200);

  // 1) leitura do cabecalho do trace (id, inicio, duracao, servicos)
  await rec.shot(page);
  rec.hold(13);

  // 2) clique real no span do worker -> abre os atributos do span
  await page.getByText('run/solver.run_fenicsx').first().click();
  await page.waitForTimeout(400);
  for (let i = 0; i < 20; i += 1) {
    await rec.shot(page);
    if (i === 3) await page.waitForTimeout(400);
  }

  // 3) abre "Span attributes" — celery.action=run, state, message id do Celery
  await page.getByText('Span attributes', { exact: true }).first().click().catch(() => {});
  await page.waitForTimeout(450);
  for (let i = 0; i < 14; i += 1) await rec.shot(page);

  // 4) rolagem suave revelando o resto dos atributos (se houver transbordo)
  const sc = await findScroller(page);
  console.log('scroller', JSON.stringify(sc));
  const target = sc ? Math.min(sc.over, 460) : 0;
  await scrollSweep(page, rec, { selector: '[data-vid-scroller]', from: 0, to: target, frames: 26 });

  // 5) zoom lento sobre a cascata de spans
  const KB = 46;
  for (let i = 0; i < KB; i += 1) {
    const z = 1 + 0.045 * easeInOut(i / (KB - 1));
    await rec.shot(page, { clip: kenBurns(z, 0.5, 0.78) });
  }

  console.log('s7b frames =', rec.count);
  await browser.close();
})();
