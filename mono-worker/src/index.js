/**
 * Посередник для monobank «Покупка частинами» (Cloudflare Worker).
 * Секрет магазину mono зберігається тут (Worker secrets MONO_STORE_ID, MONO_SECRET), а не на сайті.
 *
 * POST /create  {site, phone, total, parts, products:[{name,count,sum}]}  -> заявка в mono
 * POST /state   {order_id}                                               -> стан заявки
 * POST /callback (викликає mono)                                         -> перевірка підпису, 200
 * GET  /health                                                           -> перевірка, що Worker налаштований
 */
const ORIGINS = [
  'https://doctorson.com.ua', 'https://www.doctorson.com.ua',
  'https://doctordeco.com.ua', 'https://www.doctordeco.com.ua',
];
const ALLOWED_PARTS = [3, 4, 5, 6]; // максимум 6 платежів (рішення Ігоря)
const MAX_TOTAL = 300000;

function cors(origin) {
  const ok = ORIGINS.includes(origin);
  return ok ? {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  } : {};
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors(origin)),
  });
}

async function sign(body, secret) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  let s = '';
  new Uint8Array(sig).forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s);
}

async function mono(env, path, payload) {
  const body = JSON.stringify(payload);
  const res = await fetch((env.MONO_BASE_URL || 'https://u2.monobank.com.ua') + '/api/order/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'store-id': env.MONO_STORE_ID, 'signature': await sign(body, env.MONO_SECRET) },
    body,
  });
  let data = {};
  try { data = await res.json(); } catch (e) { data = {}; }
  return { status: res.status, data };
}

function kyivDate() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function clean(s, n) { return String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n); }

/* ---------- Telegram-сповіщення (TG_BOT_TOKEN, TG_CHAT_ID — секрети Worker) ---------- */
const SUB_UA = {
  WAITING_FOR_CLIENT: 'чекаємо підтвердження клієнта в застосунку',
  WAITING_FOR_STORE_CONFIRM: 'клієнт підтвердив — ПОТРІБНО ПІДТВЕРДИТИ ВІДВАНТАЖЕННЯ',
  ACTIVE: 'оформлено, діє', DONE: 'виконано', RETURNED: 'повернення',
  CLIENT_NOT_FOUND: 'номер не знайдено в monobank', EXCEEDED_SUM_LIMIT: 'не вистачає ліміту у клієнта',
  PAY_PARTS_ARE_NOT_ACCEPTABLE: 'така кількість платежів недоступна', EXISTS_OTHER_OPEN_ORDER: 'у клієнта є інша незавершена заявка',
  NOT_ENOUGH_MONEY_FOR_INIT_DEBIT: 'не вистачає грошей на перший платіж', CLIENT_PUSH_TIMEOUT: 'клієнт не відповів вчасно',
  FRAUD_REJECTED: 'відхилено банком', RESTRICTED_BY_RISKS: 'відхилено банком (ризики)', REJECTED_BY_CLIENT: 'клієнт відмовився',
  REJECTED_BY_STORE: 'скасовано магазином', FAIL: 'помилка на боці monobank',
};
function esc(t) { return String(t == null ? '' : t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function money(n) { return Math.round(Number(n) || 0).toLocaleString('uk-UA').replace(/\u00a0/g, ' ') + ' грн'; }
function chats(env) { return String(env.TG_CHAT_ID || '').split(',').map((x) => x.trim()).filter(Boolean); }
async function tgApi(env, method, payload) {
  if (!env.TG_BOT_TOKEN) return null;
  try {
    const r = await fetch('https://api.telegram.org/bot' + env.TG_BOT_TOKEN + '/' + method, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    return await r.json();
  } catch (e) { return null; }
}
async function tg(env, text, buttons) {
  for (const id of chats(env)) {
    const m = { chat_id: id, text, parse_mode: 'HTML', disable_web_page_preview: true };
    if (buttons) m.reply_markup = { inline_keyboard: buttons };
    await tgApi(env, 'sendMessage', m);
  }
}
async function tgSecret(env) { return (await sign('tg-webhook', env.MONO_SECRET || 'x')).replace(/[^A-Za-z0-9]/g, '').slice(0, 40); }
function confirmButtons(orderId) {
  return [[{ text: '✅ Підтвердити відвантаження', callback_data: 'c:' + orderId }],
    [{ text: '❌ Скасувати заявку', callback_data: 'r:' + orderId }]];
}

async function create(req, env, origin) {
  let b;
  try { b = await req.json(); } catch (e) { return json({ ok: false, error: 'bad_json' }, 400, origin); }
  let digits = String(b.phone || '').replace(/\D/g, '');
  if (/^0\d{9}$/.test(digits)) digits = '38' + digits;
  const phone = '+' + digits;
  if (!/^\+380\d{9}$/.test(phone)) return json({ ok: false, error: 'bad_phone' }, 400, origin);
  const total = Math.round(Number(b.total) * 100) / 100;
  if (!(total > 0 && total <= MAX_TOTAL)) return json({ ok: false, error: 'bad_total' }, 400, origin);
  let products = Array.isArray(b.products) ? b.products.slice(0, 50).map((p) => ({
    name: clean(p.name, 200) || 'Товар',
    count: Math.max(1, Math.min(999, parseInt(p.count, 10) || 1)),
    sum: Math.round(Number(p.sum) * 100) / 100,
  })).filter((p) => p.sum > 0) : [];
  const psum = products.reduce((a, p) => a + p.sum, 0);
  if (!products.length || Math.abs(psum - total) > 1) {
    products = [{ name: 'Замовлення ' + (origin || '').replace('https://', ''), count: 1, sum: total }];
  }
  let parts = (Array.isArray(b.parts) ? b.parts : ALLOWED_PARTS).map(Number).filter((x) => ALLOWED_PARTS.includes(x));
  if (!parts.length) parts = ALLOWED_PARTS;
  const prefix = /doctordeco/.test(origin) ? 'DD' : 'DS';
  const storeOrderId = prefix + '-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const payload = {
    store_order_id: storeOrderId,
    client_phone: phone,
    total_sum: total,
    invoice: { date: kyivDate(), number: storeOrderId, source: 'INTERNET' },
    available_programs: [{ type: 'payment_installments', available_parts_count: parts }],
    products,
    result_callback: new URL('/callback', req.url).toString(),
  };
  const r = await mono(env, 'create', payload);
  const site = (origin || '').replace('https://', '').replace('www.', '');
  if (r.status >= 200 && r.status < 300 && r.data.order_id) {
    await tg(env, '🛒 <b>Нова заявка «Покупка частинами»</b>\n' + esc(site) + '\nЗаявка: <code>' + storeOrderId + '</code>\n' +
      'Сума: <b>' + money(total) + '</b>, платежів: ' + parts.join('/') + '\nТелефон: ' + esc(phone) + '\n⏳ ' + SUB_UA.WAITING_FOR_CLIENT);
    return json({ ok: true, order_id: r.data.order_id, store_order_id: storeOrderId }, 200, origin);
  }
  await tg(env, '⚠️ <b>mono не прийняв заявку</b> (' + esc(site) + ')\nСума: ' + money(total) + '\nТелефон: ' + esc(phone) + '\nПричина: ' + esc(r.data.message || r.status));
  return json({ ok: false, error: 'mono', status: r.status, message: r.data.message || '' }, 200, origin);
}

async function state(req, env, origin) {
  let b;
  try { b = await req.json(); } catch (e) { return json({ ok: false, error: 'bad_json' }, 400, origin); }
  const id = String(b.order_id || '');
  if (!/^[\w-]{6,64}$/.test(id)) return json({ ok: false, error: 'bad_id' }, 400, origin);
  const r = await mono(env, 'state', { order_id: id });
  return json({ ok: r.status < 300, state: r.data.state, sub_state: r.data.order_sub_state }, 200, origin);
}

async function callback(req, env) {
  const body = await req.text();
  const expected = await sign(body, env.MONO_SECRET);
  if (req.headers.get('signature') !== expected) return new Response('bad signature', { status: 401 });
  let b = {};
  try { b = JSON.parse(body); } catch (e) {}
  const id = String(b.order_id || '');
  const st = b.state || '', sub = b.order_sub_state || b.sub_state || '';
  let info = {};
  if (id) { const d = await mono(env, 'data', { order_id: id }); if (d.status < 300) info = d.data || {}; }
  const ref = info.store_order_id || id;
  const head = (st === 'FAIL' ? '❌ <b>Не оформлено</b>' : sub === 'WAITING_FOR_STORE_CONFIRM' ? '👍 <b>Клієнт підтвердив покупку частинами</b>'
    : st === 'SUCCESS' ? '✅ <b>Покупка частинами оформлена</b>' : 'ℹ️ <b>Заявка mono</b>');
  await tg(env, head + '\nЗаявка: <code>' + esc(ref) + '</code>' + (info.total_sum ? '\nСума: ' + money(info.total_sum) : '') +
    '\nСтатус: ' + esc(SUB_UA[sub] || sub || st), sub === 'WAITING_FOR_STORE_CONFIRM' && id ? confirmButtons(id) : null);
  return new Response('ok');
}

/* Telegram: кнопки «Підтвердити / Скасувати» і /start */
async function telegram(req, env) {
  if (req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== await tgSecret(env)) return new Response('no', { status: 401 });
  let u = {};
  try { u = await req.json(); } catch (e) {}
  if (u.message && u.message.chat) {
    await tgApi(env, 'sendMessage', { chat_id: u.message.chat.id,
      text: 'Ваш chat id: ' + u.message.chat.id + '\nВнесіть його в Cloudflare як TG_CHAT_ID, щоб отримувати сповіщення про «Покупку частинами».' });
    return new Response('ok');
  }
  const q = u.callback_query;
  if (!q) return new Response('ok');
  const chatId = String(q.message && q.message.chat && q.message.chat.id);
  if (!chats(env).includes(chatId)) { await tgApi(env, 'answerCallbackQuery', { callback_query_id: q.id, text: 'Немає доступу' }); return new Response('ok'); }
  const m = /^([cr]):([\w-]{6,64})$/.exec(q.data || '');
  if (!m) return new Response('ok');
  const r = await mono(env, m[1] === 'c' ? 'confirm' : 'reject', { order_id: m[2] });
  const ok = r.status < 300;
  const res = ok ? (m[1] === 'c' ? '✅ Відвантаження підтверджено. Гроші надійдуть від monobank.' : '❌ Заявку скасовано.')
    : '⚠️ Не вдалося: ' + (r.data.message || r.status);
  await tgApi(env, 'answerCallbackQuery', { callback_query_id: q.id, text: ok ? 'Готово' : 'Помилка' });
  await tgApi(env, 'editMessageText', { chat_id: chatId, message_id: q.message.message_id, parse_mode: 'HTML',
    text: (q.message.text ? esc(q.message.text) + '\n\n' : '') + res });
  return new Response('ok');
}

async function tgSetup(req, env) {
  if (!env.TG_BOT_TOKEN) return new Response('Спочатку додайте секрет TG_BOT_TOKEN', { status: 503 });
  const url = new URL('/tg', req.url).toString();
  const r = await tgApi(env, 'setWebhook', { url, secret_token: await tgSecret(env), allowed_updates: ['message', 'callback_query'] });
  return new Response(r && r.ok ? 'Готово: бот підключено. Напишіть боту /start.' : 'Помилка: ' + JSON.stringify(r),
    { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}


/* Кожне замовлення з сайтів -> Telegram */
async function order(req, env, origin) {
  let b;
  try { b = await req.json(); } catch (e) { return json({ ok: false }, 400, origin); }
  const site = (origin || '').replace('https://', '').replace('www.', '');
  const L = (v, n) => esc(clean(v, n));
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 30)
    .map((i) => '• ' + L(i.name, 150) + ' × ' + L(i.count, 5) + ' — ' + L(i.sum, 30)).join('\n');
  const lines = [
    (b.abandoned ? '🛒 <b>Незавершене замовлення</b> (клієнт не натиснув «Оформити») — ' : '🧾 <b>Нове замовлення</b> — ') + esc(site),
    '👤 ' + L(b.name, 80) + (b.phone ? ', ' + L(b.phone, 30) : '') + (b.email ? ', ' + L(b.email, 80) : ''),
    items,
    b.total ? '💰 Разом: <b>' + L(b.total, 30) + '</b>' : '',
    String(b.details || '').split(/\r?\n/).slice(0, 10).map((x) => L(x, 300)).filter(Boolean).join('\n'),
  ].filter(Boolean);
  await tg(env, lines.join('\n'));
  return json({ ok: true }, 200, origin);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (url.pathname === '/health') {
      return json({ ok: !!(env.MONO_STORE_ID && env.MONO_SECRET), telegram: !!env.TG_BOT_TOKEN, chats: chats(env).length }, 200, origin);
    }
    if (url.pathname === '/callback' && req.method === 'POST') return callback(req, env);
    if (url.pathname === '/tg' && req.method === 'POST') return telegram(req, env);
    if (url.pathname === '/tg-setup') return tgSetup(req, env);
    if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405, origin);
    if (!ORIGINS.includes(origin)) return json({ ok: false, error: 'origin' }, 403, origin);
    if (!env.MONO_STORE_ID || !env.MONO_SECRET) return json({ ok: false, error: 'not_configured' }, 503, origin);
    if (url.pathname === '/create') return create(req, env, origin);
    if (url.pathname === '/state') return state(req, env, origin);
    if (url.pathname === '/order') return order(req, env, origin);
    return json({ ok: false, error: 'not_found' }, 404, origin);
  },
};
