/**
 * site-edge — наш Cloudflare Worker перед doctorson.com.ua і doctordeco.com.ua (замість доробок у MiruMir).
 *  /llms.txt, /llms-full.txt  — з GitHub Pages (генеруються щодня в doctorson-feeds)
 *  /robots.txt                — наш текст (src/robots_*.txt)
 *  /_bots                     — журнал заходів ботів (D1), вхід за ключем BOTS_KEY (секрет Worker, задає Ігор)
 *  HTML-сторінки              — виправлення hreflang; запис заходів ботів
 * Записуються лише боти (за User-Agent); дані відвідувачів-людей не зберігаються.
 */
import ROBOTS_SON from './robots_son.txt';
import ROBOTS_DECO from './robots_deco.txt';

const GH = 'https://ikurilo-arch.github.io/doctorson-feeds/llms/';
const KEEP_DAYS = 90;

// [назва, група, шаблон User-Agent]
const BOTS = [
  ['OAI-SearchBot', 'AI', /OAI-SearchBot/i], ['ChatGPT-User', 'AI', /ChatGPT-User/i], ['GPTBot', 'AI', /GPTBot/i],
  ['Claude-SearchBot', 'AI', /Claude-SearchBot/i], ['Claude-User', 'AI', /Claude-User/i], ['ClaudeBot', 'AI', /ClaudeBot|anthropic-ai/i],
  ['Perplexity-User', 'AI', /Perplexity-User/i], ['PerplexityBot', 'AI', /PerplexityBot/i],
  ['Google-Extended', 'AI', /Google-Extended/i], ['GoogleOther', 'AI', /GoogleOther/i], ['Gemini', 'AI', /Google-Gemini|Gemini-Deep-Research/i],
  ['Applebot-Extended', 'AI', /Applebot-Extended/i], ['Meta AI', 'AI', /meta-externalagent|meta-externalfetcher/i],
  ['Bytespider', 'AI', /Bytespider/i], ['CCBot', 'AI', /CCBot/i], ['Amazonbot', 'AI', /Amazonbot/i], ['DuckAssistBot', 'AI', /DuckAssistBot/i],
  ['MistralAI', 'AI', /MistralAI-User/i], ['Cohere', 'AI', /cohere-ai|cohere-training/i], ['YouBot', 'AI', /YouBot/i],
  ['Googlebot-Image', 'Пошук', /Googlebot-Image/i], ['Storebot-Google', 'Пошук', /Storebot-Google/i], ['Google-InspectionTool', 'Пошук', /Google-InspectionTool/i],
  ['AdsBot-Google', 'Пошук', /AdsBot-Google|Mediapartners-Google/i], ['Googlebot', 'Пошук', /Googlebot/i],
  ['Bingbot', 'Пошук', /bingbot|BingPreview/i], ['Applebot', 'Пошук', /Applebot/i], ['YandexBot', 'Пошук', /YandexBot|YandexImages/i],
  ['DuckDuckBot', 'Пошук', /DuckDuckBot/i], ['Seznam', 'Пошук', /SeznamBot/i],
  ['Facebook', 'Соцмережі', /facebookexternalhit|facebookcatalog/i], ['Telegram', 'Соцмережі', /TelegramBot/i], ['Viber', 'Соцмережі', /Viber/i],
  ['WhatsApp', 'Соцмережі', /WhatsApp/i], ['Twitter/X', 'Соцмережі', /Twitterbot/i], ['Slack', 'Соцмережі', /Slackbot/i], ['Pinterest', 'Соцмережі', /Pinterest/i],
  ['AhrefsBot', 'SEO-сервіси', /AhrefsBot/i], ['SemrushBot', 'SEO-сервіси', /SemrushBot/i], ['dotbot', 'SEO-сервіси', /dotbot/i], ['MJ12bot', 'SEO-сервіси', /MJ12bot/i],
  ['DataForSeo', 'SEO-сервіси', /DataForSeoBot/i], ['Screaming Frog', 'SEO-сервіси', /Screaming Frog/i],
  ['Інший бот', 'Інші', /bot\b|crawler|spider|crawl|slurp|fetcher/i],
];
function whichBot(ua) {
  if (!ua) return null;
  for (const [name, grp, re] of BOTS) if (re.test(ua)) return { name, grp };
  return null;
}
// офіційні мережі пошукових систем: так видно підробних «Googlebot»
const REAL_ASN = { Googlebot: [15169, 396982], 'Googlebot-Image': [15169], 'Storebot-Google': [15169], 'Google-InspectionTool': [15169], Bingbot: [8075] };

const site = (host) => (host.includes('doctordeco') ? 'deco' : 'son');

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const t0 = Date.now();
    const ua = req.headers.get('user-agent') || '';
    const bot = whichBot(ua);
    const p = url.pathname;

    let res;
    if (p.startsWith('/_bots')) return dashboard(req, env, url);
    if (p === '/llms.txt' || p === '/llms-full.txt') res = await llms(site(url.hostname), p.slice(1));
    else if (p === '/robots.txt') res = text(site(url.hostname) === 'deco' ? ROBOTS_DECO : ROBOTS_SON, 3600);
    else res = await page(req, url);

    if (bot && env.DB) {
      const cf = req.cf || {};
      ctx.waitUntil(env.DB.prepare('INSERT INTO hits (ts,host,bot,grp,ua,ip,asn,org,path,status,ms) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(t0, url.hostname.replace(/^www\./, ''), bot.name, bot.grp, ua.slice(0, 300), req.headers.get('cf-connecting-ip') || '',
          cf.asn || 0, (cf.asOrganization || '').slice(0, 80), (p + url.search).slice(0, 400), res.status, Date.now() - t0)
        .run().catch(() => {}));
    }
    return res;
  },
  async scheduled(ev, env) {
    if (env.DB) await env.DB.prepare('DELETE FROM hits WHERE ts < ?').bind(Date.now() - KEEP_DAYS * 864e5).run();
  },
};

function text(body, maxAge) {
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=' + (maxAge || 3600) } });
}

async function llms(s, file) {
  const r = await fetch(GH + s + '/' + file, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!r.ok) return new Response('Not found', { status: 404 });
  return text(r.body, 3600);
}


/* ---------------- DoctorDeco: перший екран одразу в HTML (без «стрибків» від np-widget.js, PageSpeed) ----------------
   Тексти мають ЗБІГАТИСЯ з np-widget.js (initDecoSlider, initDecoTopBar, initCrossSites) — скрипт їх лише «оживляє». */
const NPB = 'https://ikurilo-arch.github.io/doctorson-feeds/np/banners/';
function kyivToday() { const d = new Date(Date.now() + 2 * 3600e3); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); }
function occasion(ua) {
  const T = (u, r) => (ua ? u : r), now = kyivToday(), y = now.getUTCFullYear();
  const D = (m, d) => new Date(Date.UTC(y, m, d));
  const nth = (m, wd, n) => { const d = D(m, 1); let c = 0; for (;;) { if (d.getUTCDay() === wd && ++c === n) return new Date(d); d.setUTCDate(d.getUTCDate() + 1); } };
  const L = [
    [D(0, 7), T('Різдва', 'Рождества')], [D(1, 14), T('Дня закоханих', 'Дня влюблённых')], [D(2, 8), T('8 Березня', '8 Марта')],
    [nth(4, 0, 2), T('Дня матері', 'Дня матери')], [nth(5, 0, 3), T('Дня батька', 'Дня отца')], [D(9, 1), T('Дня захисників', 'Дня защитников')],
    [D(11, 6), T('Миколая', 'Николая')], [D(11, 25), T('Різдва', 'Рождества')], [D(11, 31), T('Нового року', 'Нового года')],
  ];
  let best = null;
  for (const o of L) { const d = Math.round((o[0] - now) / 864e5); if (d >= 0 && d <= 30 && (!best || d < best.days)) best = { gen: o[1], days: d }; }
  return best;
}
function decoSlides(ua) {
  const L = ua ? '/uk' : '/ru', OC = occasion(ua);
  return {
    'SUPERNOVA CHANDELIER': { img: 'eglo', href: L + '/eglo',
      t: ua ? 'Світло EGLO зі складу в Києві' : 'Свет EGLO со склада в Киеве',
      d: ua ? 'Люстри, бра, стельові та вуличні світильники австрійського бренду EGLO — сотні моделей у наявності, відправимо одразу.' : 'Люстры, бра, потолочные и уличные светильники австрийского бренда EGLO — сотни моделей в наличии, отправим сразу.',
      b: ua ? 'Обрати світильник' : 'Выбрать светильник' },
    'DIAMOND EMERALD SIDEBOARD': { img: 'gift', href: '#podarunok',
      t: OC ? (ua ? 'Подарунок до ' : 'Подарок к ') + OC.gen + '?' : (ua ? 'Не знаєте, що подарувати?' : 'Не знаете, что подарить?'),
      d: (OC ? (OC.days <= 3 ? (ua ? 'До свята ' + (OC.days ? OC.days + ' дн.' : 'сьогодні') + ' — подаруйте сертифікат: приходить одразу, отримувач обере сам. ' : 'До праздника ' + (OC.days ? OC.days + ' дн.' : 'сегодня') + ' — подарите сертификат: приходит сразу, получатель выберет сам. ')
        : (ua ? 'До свята ' + OC.days + ' дн. — встигнемо доставити. ' : 'До праздника ' + OC.days + ' дн. — успеем доставить. ')) : '') +
        (ua ? 'Оберіть, кому і на яку суму, — покажемо світильники, годинники й декор з наявності.' : 'Выберите, кому и на какую сумму, — покажем светильники, часы и декор из наличия.'),
      b: ua ? 'Підібрати подарунок' : 'Подобрать подарок' },
    'Fortuny': { img: 'calc', href: '#calc',
      t: ua ? 'Безкоштовний розрахунок освітлення' : 'Бесплатный расчёт освещения',
      d: ua ? 'Надішліть план або фото кімнати — підберемо світильники й порахуємо, скільки світла потрібно. У Києві та Харкові безкоштовно приїдемо на об’єкт.' : 'Пришлите план или фото комнаты — подберём светильники и рассчитаем, сколько нужно света. В Киеве и Харькове бесплатно приедем на объект.',
      b: ua ? 'Замовити розрахунок' : 'Заказать расчёт' },
  };
}
const escH = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const DECO_CSS = '<style id="npw-edge-css">.npw-xsite{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:4px 10px;padding:7px 12px;font:13px/1.35 Arial,sans-serif;text-align:center;text-decoration:none;position:relative;z-index:5}' +
  '.npw-xsite.d{background:#f3f1ec;color:#222}.npw-xsite b{font-weight:700}.npw-xsite i{font-style:normal;border-radius:12px;padding:3px 11px;font-weight:600;white-space:nowrap}.npw-xsite.d i{background:#111;color:#c8b583}' +
  '.npw-tb{display:flex;align-items:center;justify-content:center;gap:14px;padding:9px 40px 9px 14px;background:#C5B584;color:#111;font-size:14px;line-height:1.35;position:relative;text-align:center}' +
  '.npw-tb b{font-weight:700}.npw-tb-go{flex:0 0 auto;padding:7px 16px;border:0;border-radius:20px;background:#1d1d1b;color:#fff;font:inherit;font-weight:600;font-size:13px;cursor:pointer;white-space:nowrap}' +
  '.npw-tb-x{position:absolute;right:8px;top:50%;transform:translateY(-50%);border:0;background:none;font-size:22px;line-height:1;color:#111;cursor:pointer;padding:4px 8px}' +
  '.npw-tb-s{display:none}@media(max-width:767px){.npw-tb{font-size:13px;gap:10px;padding:8px 34px 8px 10px;text-align:left}.npw-tb-l{display:none}.npw-tb-s{display:inline}}</style>';
function decoBars(ua, path) {
  const sw = '<a class="npw-xsite d" data-edge="1" href="https://doctorson.com.ua/' + (ua ? 'uk' : 'ru') + '?utm_source=doctordeco&amp;utm_medium=crosslink&amp;utm_campaign=top">' +
    (ua ? '<span>Ще в нас: <b>Doctor Son</b> — італійські матраци й подушки</span><i>Перейти →</i>' : '<span>Ещё у нас: <b>Doctor Son</b> — итальянские матрасы и подушки</span><i>Перейти →</i>') + '</a>';
  const tb = /\/(cart|order|checkout)\/?$/.test(path) ? '' :
    '<div class="npw-tb" data-edge="1"><span><span class="npw-tb-l"><b>Не обирайте з 6 000 світильників самі.</b> Розкажіть про кімнату й бюджет — підберемо світло за вас безкоштовно, з наявності та під замовлення.</span>' +
    '<span class="npw-tb-s"><b>Підберемо світло за вас</b> — безкоштовно</span></span>' +
    '<button type="button" class="npw-tb-go">Залишити заявку</button><button type="button" class="npw-tb-x" aria-label="Закрити">×</button></div>';
  return sw + tb;
}

async function page(req, url) {
  const r = await fetch(req);
  // головна doctorson: тимчасовий 302 на /uk → постійний 301 (для пошуку)
  if (url.pathname === '/' && r.status === 302) {
    const loc = r.headers.get('location');
    if (loc) return Response.redirect(new URL(loc, url).toString(), 301);
  }
  const ct = r.headers.get('content-type') || '';
  if (r.status !== 200 || !ct.includes('text/html')) return r;
  const m = url.pathname.match(/^\/(uk|ru)(\/.*)?$/);
  if (!m) return r;
  const rest = m[2] || '';
  const base = url.origin;
  const uk = base + '/uk' + rest, ru = base + '/ru' + rest;
  let had = false;
  const deco = url.hostname.endsWith('doctordeco.com.ua');
  let gpt = 0, mst = 0;
  // Doctor Son (uk): старий шаблон «Купити X всього за 28963. Тривала…» / «за 0» → як у ru-версії (затвердив Ігор 31.12.2026)
  const fixTitle = (t) => {
    const mt = t.match(/^\s*Купити\s+(.+?)\s+всього за\s+[\d.,\s]*\.\s*Тривала гарантія.*$/s);
    return mt ? mt[1].trim() + ' — купити з доставкою по Україні | Doctor Son' : null;
  };
  const fixDesc = (t) => {
    const mt = t.match(/^\s*Замовити\s+(.+?)\s+за вигідною ціною в\s+[\d.,\s]*\s+з можливістю повернення/s);
    return mt ? 'Купити ' + mt[1].trim() + ' за вигідною ціною ⭐ Офіційна гарантія ✅ Доставка по всій Україні Новою поштою ✔ Оплата частинами ☎ +38 (050) 403-33-44' : null;
  };
  let titleBuf = '';
  const ua = m[1] === 'uk';
  const noBars = /\/(cart|order|checkout|success-purchase|order_confirmed)/.test(url.pathname);
  const isHome = rest === '' || rest === '/';
  const SL = deco && isHome ? decoSlides(ua) : null;
  let cur = null, slideTitle = '', inTitle = false, firstImg = true;
  const rw = new HTMLRewriter();
  if (deco) {
    rw.on('head', { element(el) { el.append(DECO_CSS, { html: true });
        if (SL) el.append('<link rel="preload" as="image" href="' + NPB + 'eglo-m.webp" media="(max-width: 639px)" fetchpriority="high"><link rel="preload" as="image" href="' + NPB + 'eglo-d.webp" media="(min-width: 640px)" fetchpriority="high">', { html: true }); } })
      .on('div.main-wrap', { element(el) { if (!noBars) el.prepend(decoBars(ua, url.pathname), { html: true }); } });
    if (SL) {
      rw.on('.main-slider-item', { element() { cur = null; slideTitle = ''; } })
        .on('.main-slider-title', { element(el) { inTitle = true; el.onEndTag(() => { inTitle = false; }); },
          text(t) { slideTitle += t.text; if (!t.lastInTextNode) { t.remove(); return; }
            const k = slideTitle.trim(); cur = SL[k] || null; t.replace(cur ? cur.t : slideTitle, { html: false }); slideTitle = ''; } })
        .on('.main-slider-text', { element(el) { if (cur) el.setInnerContent('<p>' + escH(cur.d) + '</p>', { html: true }); } })
        .on('a.slider-btn', { element(el) { if (cur) { el.setAttribute('href', cur.href); el.setAttribute('target', '_self'); el.setInnerContent(cur.b); } } })
        .on('a.slider-img-link', { element(el) { if (cur) { el.setAttribute('href', cur.href); el.setAttribute('aria-label', cur.t); } } })
        .on('.main-slider-item picture source', { element(el) { if (cur) el.setAttribute('srcset', NPB + cur.img + '-d.webp'); } })
        .on('.main-slider-item picture img', { element(el) { if (cur) { el.setAttribute('src', NPB + cur.img + '-m.webp'); el.setAttribute('alt', cur.t); el.removeAttribute('srcset'); } } });
    }
  }
  return rw
    .on('title', {
      text(t) {
        if (deco) return;
        titleBuf += t.text;
        if (!t.lastInTextNode) { t.remove(); return; }
        const f = fixTitle(titleBuf);
        t.replace(f || titleBuf, { html: false });
        titleBuf = '';
      },
    })
    .on('meta[property="og:title"]', { element(el) { if (deco) return; const f = fixTitle(el.getAttribute('content') || ''); if (f) el.setAttribute('content', f); } })
    .on('meta[name="description"]', { element(el) { if (deco) return; const f = fixDesc(el.getAttribute('content') || ''); if (f) el.setAttribute('content', f); } })
    .on('meta[property="og:description"]', { element(el) { if (deco) return; const f = fixDesc(el.getAttribute('content') || ''); if (f) el.setAttribute('content', f); } })
    // DoctorDeco: лише один H1 (картка товару — 2-й заголовок видимий і на телефоні, і на комп’ютері; головна — 1-й слайд)
    .on('h1.good-page-title', { element(el) { if (deco && ++gpt !== 2) el.tagName = 'div'; } })
    .on('h1.main-slider-title', { element(el) { if (deco && ++mst !== 1) el.tagName = 'div'; } })
    .on('link[hreflang]', {
      element(el) {
        had = true;
        const h = (el.getAttribute('hreflang') || '').toLowerCase();
        if (h === 'x-default') el.setAttribute('href', uk);   // основна мова — українська
      },
    })
    .on('head', {
      element(el) {
        el.onEndTag((end) => {
          if (!had) end.before('<link rel="alternate" hreflang="uk-UA" href="' + uk + '" /><link rel="alternate" hreflang="ru-UA" href="' + ru +
            '" /><link rel="alternate" hreflang="x-default" href="' + uk + '" />', { html: true });
        });
      },
    })
    .transform(r);
}

/* ---------------- сторінка «Боти» ---------------- */
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const s = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg));
  return [...new Uint8Array(s)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const html = (body, status) => new Response('<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Боти на сайтах</title><style>' +
  'body{font:14px/1.45 system-ui,sans-serif;margin:0;background:#f6f6f4;color:#222}main{max-width:1200px;margin:0 auto;padding:18px}h1{font-size:22px;margin:4px 0 14px}h2{font-size:17px;margin:26px 0 8px}' +
  'table{border-collapse:collapse;width:100%;background:#fff;border-radius:8px;overflow:hidden}th,td{padding:6px 9px;border-bottom:1px solid #eee;text-align:left;vertical-align:top}th{background:#fafafa;font-weight:600}' +
  'td.n{text-align:right;white-space:nowrap}.bar{height:9px;background:#C5B584;border-radius:4px}form.f{display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:#fff;padding:10px;border-radius:8px}' +
  'select,input,button{font:inherit;padding:5px 8px}a{color:#7a6a2f}.g{font-size:12px;color:#777}.bad{color:#b00}.ok{color:#2E9E5B}.url{word-break:break-all}.cards{display:flex;gap:10px;flex-wrap:wrap}.card{background:#fff;border-radius:8px;padding:10px 14px;min-width:140px}.card b{font-size:22px;display:block}' +
  '</style></head><body><main>' + body + '</main></body></html>', { status: status || 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });

async function dashboard(req, env, url) {
  if (!env.BOTS_KEY) return html('<h1>Журнал ботів</h1><p>Не задано ключ BOTS_KEY (Cloudflare → Workers → site-edge → Settings → Variables and Secrets).</p>', 503);
  if (!env.DB) return html('<h1>Журнал ботів</h1><p>База D1 не підключена.</p>', 503);
  const good = await hmac(env.BOTS_KEY, 'bots-v1');
  const cookie = (req.headers.get('cookie') || '').match(/(?:^|;\s*)npwbots=([a-f0-9]+)/);
  if (req.method === 'POST') {
    const f = await req.formData();
    if ((await hmac(String(f.get('key') || ''), 'bots-v1')) === good) {
      return new Response(null, { status: 303, headers: { Location: '/_bots', 'Set-Cookie': 'npwbots=' + good + '; Path=/_bots; Max-Age=7776000; HttpOnly; Secure; SameSite=Strict' } });
    }
    return html('<h1>Невірний ключ</h1><p><a href="/_bots">Спробувати ще раз</a></p>', 403);
  }
  if (!cookie || cookie[1] !== good) {
    return html('<h1>Журнал ботів</h1><form method="post" class="f"><input type="password" name="key" placeholder="Ключ" autofocus required><button>Увійти</button></form>');
  }

  const q = url.searchParams;
  const days = Math.min(90, Math.max(1, +q.get('days') || 7));
  const host = q.get('host') || '';
  const grp = q.get('grp') || '';
  const bot = q.get('bot') || '';
  const like = (q.get('q') || '').trim();
  const since = Date.now() - days * 864e5;
  const where = ['ts >= ?']; const args = [since];
  if (host) { where.push('host = ?'); args.push(host); }
  if (grp) { where.push('grp = ?'); args.push(grp); }
  if (bot) { where.push('bot = ?'); args.push(bot); }
  if (like) { where.push('path LIKE ?'); args.push('%' + like + '%'); }
  const W = ' WHERE ' + where.join(' AND ');
  const run = (sql, a) => env.DB.prepare(sql).bind(...(a || args)).all().then((r) => r.results || []);

  const [tot, byBot, byDay, pages, errs, special, bots] = await Promise.all([
    run('SELECT COUNT(*) n, COUNT(DISTINCT path) p, COUNT(DISTINCT bot) b, SUM(status>=400) e FROM hits' + W),
    run('SELECT bot, grp, COUNT(*) n, COUNT(DISTINCT path) p, MAX(ts) last, SUM(status>=400) e, GROUP_CONCAT(DISTINCT org) orgs, GROUP_CONCAT(DISTINCT asn) asns FROM hits' + W + ' GROUP BY bot ORDER BY n DESC'),
    run("SELECT strftime('%Y-%m-%d', ts/1000, 'unixepoch', '+2 hours') d, grp, COUNT(*) n FROM hits" + W + ' GROUP BY d, grp ORDER BY d'),
    run('SELECT host, path, COUNT(*) n, MAX(ts) last, GROUP_CONCAT(DISTINCT bot) bots FROM hits' + W + ' GROUP BY host, path ORDER BY n DESC LIMIT 100'),
    run('SELECT host, path, status, COUNT(*) n, MAX(ts) last, GROUP_CONCAT(DISTINCT bot) bots FROM hits' + W + ' AND status >= 400 GROUP BY host, path, status ORDER BY n DESC LIMIT 50'),
    run("SELECT host, path, bot, MAX(ts) last, COUNT(*) n FROM hits" + W + " AND (path LIKE '/llms%' OR path LIKE '/robots.txt%' OR path LIKE '/sitemap%') GROUP BY host, path, bot ORDER BY last DESC LIMIT 60"),
    run('SELECT DISTINCT bot FROM hits WHERE ts >= ? ORDER BY bot', [Date.now() - 90 * 864e5]),
  ]);
  const fmt = (ts) => new Date(ts + 2 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  const opt = (v, cur, label) => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(label || v) + '</option>';
  const link = (o) => { const u = new URLSearchParams(q); Object.entries(o).forEach(([k, v]) => (v ? u.set(k, v) : u.delete(k))); return '/_bots?' + u.toString(); };
  const t = tot[0] || {};
  const legit = (r) => {
    const want = REAL_ASN[r.bot]; if (!want) return '';
    const asns = String(r.asns || '').split(',').map(Number);
    return asns.every((a) => want.includes(a)) ? ' <span class="ok" title="Запити з офіційної мережі">✔ справжній</span>' : ' <span class="bad" title="Частина запитів не з мережі пошуковика">⚠ є підробні</span>';
  };

  let out = '<h1>Боти на сайтах</h1>' +
    '<form class="f" method="get">' +
    '<select name="host">' + opt('', host, 'Обидва сайти') + opt('doctorson.com.ua', host) + opt('doctordeco.com.ua', host) + '</select>' +
    '<select name="days">' + [1, 7, 30, 90].map((d) => opt(String(d), String(days), d === 1 ? 'Доба' : d + ' днів')).join('') + '</select>' +
    '<select name="grp">' + opt('', grp, 'Усі групи') + ['AI', 'Пошук', 'Соцмережі', 'SEO-сервіси', 'Інші'].map((g) => opt(g, grp)).join('') + '</select>' +
    '<select name="bot">' + opt('', bot, 'Усі боти') + bots.map((b) => opt(b.bot, bot)).join('') + '</select>' +
    '<input name="q" value="' + esc(like) + '" placeholder="Частина адреси, напр. /catalog/">' +
    '<button>Показати</button></form>' +
    '<div class="cards" style="margin-top:12px"><div class="card"><b>' + (t.n || 0) + '</b>заходів</div><div class="card"><b>' + (t.p || 0) + '</b>різних сторінок</div><div class="card"><b>' + (t.b || 0) +
    '</b>ботів</div><div class="card"><b class="' + (t.e ? 'bad' : '') + '">' + (t.e || 0) + '</b>помилок 4xx/5xx</div></div>';

  out += '<h2>Хто заходив</h2><table><tr><th>Бот</th><th>Група</th><th>Заходів</th><th>Сторінок</th><th>Помилок</th><th>Останній захід</th><th>Мережа</th></tr>' +
    (byBot.map((r) => '<tr><td><a href="' + link({ bot: r.bot }) + '">' + esc(r.bot) + '</a>' + legit(r) + '</td><td>' + esc(r.grp) + '</td><td class="n">' + r.n + '</td><td class="n">' + r.p +
      '</td><td class="n ' + (r.e ? 'bad' : '') + '">' + (r.e || 0) + '</td><td>' + fmt(r.last) + '</td><td class="g">' + esc(String(r.orgs || '').slice(0, 80)) + '</td></tr>').join('') || '<tr><td colspan="7">Поки немає даних</td></tr>') + '</table>';

  const dmap = {}; let dmax = 1;
  byDay.forEach((r) => { (dmap[r.d] = dmap[r.d] || {})[r.grp] = r.n; });
  Object.values(dmap).forEach((o) => { dmax = Math.max(dmax, Object.values(o).reduce((a, b) => a + b, 0)); });
  out += '<h2>По днях</h2><table><tr><th>День</th><th>AI</th><th>Пошук</th><th>Інші</th><th style="width:40%"></th></tr>' +
    Object.keys(dmap).sort().reverse().map((d) => {
      const o = dmap[d], all = Object.values(o).reduce((a, b) => a + b, 0);
      return '<tr><td>' + d + '</td><td class="n">' + (o.AI || 0) + '</td><td class="n">' + (o['Пошук'] || 0) + '</td><td class="n">' + (all - (o.AI || 0) - (o['Пошук'] || 0)) +
        '</td><td><div class="bar" style="width:' + Math.round(all / dmax * 100) + '%"></div></td></tr>';
    }).join('') + '</table>';

  out += '<h2>robots.txt, sitemap, llms.txt: хто читав</h2><table><tr><th>Файл</th><th>Бот</th><th>Разів</th><th>Останній раз</th></tr>' +
    (special.map((r) => '<tr><td>' + esc(r.host.replace('.com.ua', '')) + esc(r.path) + '</td><td>' + esc(r.bot) + '</td><td class="n">' + r.n + '</td><td>' + fmt(r.last) + '</td></tr>').join('') || '<tr><td colspan="4">Поки ніхто</td></tr>') + '</table>';

  out += '<h2>Помилки, які бачили боти</h2><table><tr><th>Сторінка</th><th>Код</th><th>Разів</th><th>Боти</th><th>Останній раз</th></tr>' +
    (errs.map((r) => '<tr><td class="url"><a href="https://' + esc(r.host) + esc(r.path) + '" target="_blank" rel="noopener">' + esc(r.host.replace('.com.ua', '')) + esc(r.path) + '</a></td><td class="bad">' + r.status +
      '</td><td class="n">' + r.n + '</td><td class="g">' + esc(r.bots) + '</td><td>' + fmt(r.last) + '</td></tr>').join('') || '<tr><td colspan="5" class="ok">Помилок немає</td></tr>') + '</table>';

  out += '<h2>Сторінки (топ-100)</h2><table><tr><th>Сторінка</th><th>Заходів</th><th>Боти</th><th>Останній</th></tr>' +
    pages.map((r) => '<tr><td class="url"><a href="https://' + esc(r.host) + esc(r.path) + '" target="_blank" rel="noopener">' + esc(r.host.replace('.com.ua', '')) + esc(r.path) + '</a></td><td class="n">' + r.n +
      '</td><td class="g">' + esc(String(r.bots).slice(0, 120)) + '</td><td>' + fmt(r.last) + '</td></tr>').join('') + '</table>' +
    '<p class="g">Записуються лише боти (за User-Agent), записи зберігаються ' + KEEP_DAYS + ' днів. Час — київський.</p>';
  return html(out);
}
