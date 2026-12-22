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
  if (r.status >= 200 && r.status < 300 && r.data.order_id) {
    return json({ ok: true, order_id: r.data.order_id, store_order_id: storeOrderId }, 200, origin);
  }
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
  return new Response('ok');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (url.pathname === '/health') {
      return json({ ok: !!(env.MONO_STORE_ID && env.MONO_SECRET) }, 200, origin);
    }
    if (url.pathname === '/callback' && req.method === 'POST') return callback(req, env);
    if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405, origin);
    if (!ORIGINS.includes(origin)) return json({ ok: false, error: 'origin' }, 403, origin);
    if (!env.MONO_STORE_ID || !env.MONO_SECRET) return json({ ok: false, error: 'not_configured' }, 503, origin);
    if (url.pathname === '/create') return create(req, env, origin);
    if (url.pathname === '/state') return state(req, env, origin);
    return json({ ok: false, error: 'not_found' }, 404, origin);
  },
};
