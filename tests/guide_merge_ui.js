// Справочник «Куда сдать», склеенный со статьёй журнала (GUIDE_ARTICLE в site/js/app.js, 19.12.2026):
// адрес справочника — 301 на статью, в карте сайта его нет; плитки «Сортировки» и «Ещё по теме» ведут на статью;
// внутри статьи — шпаргалка «что принимают и как подготовить» (на сайте и на странице сервера); переход по старой
// ссылке внутри сайта открывает статью. Остальные страницы справочника работают как раньше.
// Нужен стенд с сайтом и PocketBase, в базе — статьи сайта (без них склейки нет и проверять нечего):
//   BASE=http://localhost:8088 node tests/guide_merge_ui.js
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const B = process.env.BASE || 'http://localhost:8088';
const fails = [];
const check = (n, ok) => { console.log((ok ? 'PASS ' : 'FAIL ') + n); if (!ok) fails.push(n); };
const strip = (h) => h.replace(/<script[\s\S]*?<\/script>/g, '');
(async () => {
  const src = fs.readFileSync(path.join(__dirname, '../site/js/app.js'), 'utf8');
  const MAP = new Function('return ' + src.match(/const GUIDE_ARTICLE = (\{[^\n]*?\});/)[1])();
  const arts = (await (await fetch(B + "/api/collections/content/records?filter=(key='site')")).json()).items[0].data.articles || [];
  const pairs = Object.entries(MAP).map(([s, id]) => [s, arts.find((a) => a.id === id)]).filter((x) => x[1]);
  if (!pairs.length) { console.log('SKIP: none of the merged articles is in this base'); process.exit(0); }
  const url = (a) => '/zhurnal/' + (a.slug || a.id);
  const sm = await (await fetch(B + '/sitemap.xml')).text();
  for (const [s, a] of pairs) {
    const r = await fetch(B + '/sortirovka/' + s, { redirect: 'manual' });
    check(`/sortirovka/${s} → 301 ${url(a).slice(0, 50)}…`, r.status === 301 && (r.headers.get('location') || '').endsWith(url(a)));
    check(`/sortirovka/${s} is not in the sitemap, its article is`, !sm.includes('/sortirovka/' + s + '<') && sm.includes(url(a) + '<'));
    const h = strip(await (await fetch(B + url(a))).text());
    check(`server page of the article: the cheat sheet (${s})`, h.includes('Шпаргалка: что принимают и как подготовить') && h.includes('<h3>Не принимают</h3>'));
  }
  const kept = (await fetch(B + '/sortirovka/steklo', { redirect: 'manual' })).status;
  check('a guide without a twin (стекло) stays as it was', kept === 200 && sm.includes('/sortirovka/steklo<'));
  const b = await chromium.launch();
  try {
    const c = await b.newContext({ viewport: { width: 390, height: 844 } });
    await c.addInitScript(() => { try { sessionStorage.setItem('db-splash', '1'); localStorage.setItem('db-tour-done', '1'); } catch (e) {} });
    const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.route(/mc\.yandex|fonts\.g/, (r) => r.abort());
    // the tiles on /sortirovka lead straight to the articles
    await p.goto(B + '/sortirovka'); await p.waitForSelector('#kuda-sdat .g-tile');
    const tiles = await p.$$eval('#kuda-sdat .g-tile', (x) => x.map((a) => a.getAttribute('href')));
    check('/sortirovka: the merged topics\' tiles lead to the articles, the rest to the guide', pairs.every(([s, a]) => tiles.includes(url(a)) && !tiles.includes('/sortirovka/' + s)) && tiles.includes('/sortirovka/steklo'));
    // a tile: the article with the cheat sheet
    const [s0, a0] = pairs[0];
    await p.click(`#kuda-sdat .g-tile[href="${url(a0)}"]`); await p.waitForSelector('.art-cheat');
    const cheat = await p.$eval('.art-cheat', (x) => ({ t: x.innerText, yes: x.querySelectorAll('.g-yes li').length, steps: x.querySelectorAll('.g-steps li').length }));
    check(`the article «${a0.title.slice(0, 30)}…»: the cheat sheet with what is accepted and how to prepare`, new URL(p.url()).pathname === url(a0) && cheat.yes >= 1 && cheat.steps >= 1 && cheat.t.includes('Не принимают'));
    // an old link to the guide inside the site opens the article
    await p.evaluate((h) => { const a = document.createElement('a'); a.href = h; a.id = 'old'; a.textContent = 'x'; document.body.append(a); }, '/sortirovka/' + s0);
    await p.click('#old'); await p.waitForTimeout(1200);
    check('an old link /sortirovka/' + s0 + ' inside the site opens the article', new URL(p.url()).pathname === url(a0) && !!(await p.$('.art-cheat')));
    // «Ещё по теме» on a kept guide: a chip to a merged topic leads to its article (стекло ↔ … or бумага → тетрапак)
    await p.goto(B + '/sortirovka/bumaga'); await p.waitForSelector('.g-rel');
    const rel = await p.$$eval('.g-rel a', (x) => x.map((a) => a.getAttribute('href')));
    const tetra = pairs.find(([s]) => s === 'tetrapak');
    if (tetra) check('«Ещё по теме» on /sortirovka/bumaga: тетрапак leads to its article', rel.includes(url(tetra[1])) && !rel.includes('/sortirovka/tetrapak'));
    check('no script errors ' + errs.join('; '), errs.length === 0);
  } finally { await b.close(); }
  console.log(fails.length ? 'FAILED\n' + fails.join('\n') : 'ALL OK'); process.exit(fails.length ? 1 : 0);
})();
