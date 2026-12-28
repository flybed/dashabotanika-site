// SEO-шлифовка (19.12.2026):
// - заголовок вкладки ≤ 70 знаков: « — DashaBotanika» только пока влезает, длинным статьям — короткий (SHORT_TITLES);
// - игра, мир, эко-тест — noindex и не в карте сайта; «Сезонные продукты осенью» → 301 «Зимние витамины»;
// - ссылки в тексте статей на склеенный справочник ведут сразу на статью, без перенаправления (сайт и сервер);
// - «Читайте также»: статьи по теме + соседние; на сайте те же, что на странице сервера, без скрытой новости.
// Нужен стенд с сайтом и PocketBase, в базе — статьи сайта:  BASE=http://localhost:8088 node tests/seo_polish_ui.js
const { chromium } = require('playwright');
const B = process.env.BASE || 'http://localhost:8088';
const fails = [];
const check = (n, ok) => { console.log((ok ? 'PASS ' : 'FAIL ') + n); if (!ok) fails.push(n); };
const strip = (h) => h.replace(/<script[\s\S]*?<\/script>/g, '');
const un = (s) => (s || '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
(async () => {
  const arts = (await (await fetch(B + "/api/collections/content/records?filter=(key='site')")).json()).items[0].data.articles || [];
  const sm = await (await fetch(B + '/sitemap.xml')).text();
  const urls = [...sm.matchAll(/<loc>https:\/\/dashabotanika\.ru([^<]*)<\/loc>/g)].map((m) => m[1] || '/').filter((u) => !u.startsWith('/darom/v/'));
  const long = [];
  for (const u of urls) {
    const t = un((strip(await (await fetch(B + u)).text()).match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
    const a = arts.find((x) => u === '/zhurnal/' + (x.slug || x.id));
    if (t.length > 70) long.push(u + ' (' + t.length + ')');
  }
  check('every title ≤ 70 (' + long.join(', ') + ')', long.length === 0);
  // service pages without search demand: on the site, noindex, not in the sitemap
  for (const u of ['/igra', '/mir', '/eko-test']) {
    const h = await (await fetch(B + u)).text();
    check(`${u}: noindex, not in the sitemap, the page itself is there`, h.includes('<meta name="robots" content="noindex, follow">') && !sm.includes('dashabotanika.ru' + u + '<') && /<h1/.test(strip(h)));
  }
  // the sixth pair: «Сезонные продукты осенью» → «Зимние витамины»
  const sez = arts.find((x) => x.id === 'a5r175me'), zim = arts.find((x) => x.id === 'ackt8qkf');
  if (sez && zim) {
    const r = await fetch(B + '/zhurnal/' + sez.slug, { redirect: 'manual' });
    check('«Сезонные продукты осенью» → 301 «Зимние витамины», not in the sitemap', r.status === 301 && (r.headers.get('location') || '').endsWith('/zhurnal/' + zim.slug) && !sm.includes(sez.slug));
  }
  // a link to a merged guide inside an article's text
  const withLink = arts.find((a) => /\]\(\/sortirovka\/(odezhda|batareyki|tekhnika|lampochki|tetrapak)\)/.test(a.body || ''));
  const b = await chromium.launch();
  try {
    const c = await b.newContext({ viewport: { width: 390, height: 844 } });
    await c.addInitScript(() => { try { sessionStorage.setItem('db-splash', '1'); localStorage.setItem('db-tour-done', '1'); } catch (e) {} });
    const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.route(/mc\.yandex|fonts\.g/, (r) => r.abort());
    if (withLink) {
      const u = '/zhurnal/' + (withLink.slug || withLink.id);
      const h = strip(await (await fetch(B + u)).text());
      check('server page: no link to a merged guide address in the article text', !/href="\/sortirovka\/(odezhda|batareyki|tekhnika|lampochki|tetrapak)"/.test(h));
      await p.goto(B + u); await p.waitForSelector('.art-body');
      const bad = await p.$$eval('.art-body a', (x) => x.map((a) => a.getAttribute('href')).filter((h) => /^\/sortirovka\/(odezhda|batareyki|tekhnika|lampochki|tetrapak)$/.test(h)));
      check('site: no link to a merged guide address in the article text', bad.length === 0);
    }
    // «Читайте также»: the same on the site and on the server page, on the topic, without the hidden news
    for (const key of ['kuhnya-bez-plastika', 'stirka-bez-vreda', 'kuda-sdat-batareyki']) {
      const a = arts.find((x) => (x.slug || '').startsWith(key)); if (!a) continue;
      const u = '/zhurnal/' + a.slug;
      const ssr = [...strip(await (await fetch(B + u)).text()).split('Читайте также')[1].matchAll(/href="([^"]+)"/g)].map((m) => m[1]).slice(0, 4);
      await p.goto(B + u); await p.waitForSelector('.art-more');
      const site = await p.$$eval('.art-more a', (x) => x.map((a) => a.getAttribute('href')));
      check(`«Читайте также» on ${key}: 4 links, the same on the site and the server, no hidden news`, site.length === 4 && site.join() === ssr.join() && !site.some((h) => h.includes('dashabotanika-otkrylas')));
    }
    const kb = arts.find((x) => (x.slug || '').startsWith('kuhnya-bez-plastika')), pl = arts.find((x) => (x.slug || '').startsWith('chem-zamenit-pischevuyu-plenku'));
    if (kb && pl) {
      await p.goto(B + '/zhurnal/' + kb.slug); await p.waitForSelector('.art-more');
      check('«Читайте также» is on the topic: «Кухня без пластика» → «Чем заменить пищевую плёнку»', (await p.$$eval('.art-more a', (x) => x.map((a) => a.getAttribute('href')))).includes('/zhurnal/' + pl.slug));
    }
    check('no script errors ' + errs.join('; '), errs.length === 0);
  } finally { await b.close(); }
  console.log(fails.length ? 'FAILED\n' + fails.join('\n') : 'ALL OK'); process.exit(fails.length ? 1 : 0);
})();
