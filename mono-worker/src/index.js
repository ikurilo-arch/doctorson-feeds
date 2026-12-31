/**
 * Посередник для monobank «Покупка частинами» (Cloudflare Worker).
 * Секрет магазину mono зберігається тут (Worker secrets MONO_STORE_ID, MONO_SECRET), а не на сайті.
 *
 * POST /create  {site, phone, total, parts, products:[{name,count,sum}]}  -> заявка в mono
 * POST /state   {order_id}                                               -> стан заявки
 * POST /callback (викликає mono)                                         -> перевірка підпису, 200
 * GET  /health                                                           -> перевірка, що Worker налаштований
 * POST /tryon   {image, product_image, name, kind}                       -> «Приміряти у себе» (Gemini, ключ GEMINI_API_KEY)
 * GET  /popular?site=son&days=30                                        -> що купують (для блоку «Популярні товари»)
 *   Продажі пишуться в KV (прив'язка KV або TRYON_KV): замовлення з сайтів + повідомлення боту «продано …».
 *   Зберігаються лише назви товарів і кількість — без імен і телефонів покупців.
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
    const cid = String(u.message.chat.id), text = String(u.message.text || '');
    if (chats(env).includes(cid)) {
      if (u.message.reply_to_message && await managerReply(env, u.message)) return new Response('ok');
      const sale = parseSaleText(text);
      if (sale) {
        const ok = await recordSales(env, sale.site, sale.items, 'tg');
        await tgApi(env, 'sendMessage', { chat_id: cid, text: ok
          ? '✅ Записав у продажі (' + (sale.site === 'deco' ? 'DoctorDeco' : 'Doctor Son') + '): ' + sale.items[0].name + ' × ' + sale.items[0].count
          : '⚠️ Не записав: у Cloudflare не підключене сховище KV.' });
        return new Response('ok');
      }
      const tm = /^\/?(топ|top)\s*(деко|deco)?/i.exec(text.trim());
      if (tm) {
        const site = tm[2] ? 'deco' : 'son';
        const top = await topSales(env, site, 30);
        const body = top === null ? '⚠️ Сховище KV не підключене.' : !top.length ? 'За 30 днів продажів ще немає.'
          : top.slice(0, 15).map((x, i) => (i + 1) + '. ' + x.n + ' — ' + x.c).join('\n');
        await tgApi(env, 'sendMessage', { chat_id: cid, text: '🔥 Топ продажів за 30 днів (' + (site === 'deco' ? 'DoctorDeco' : 'Doctor Son') + '):\n' + body });
        return new Response('ok');
      }
      if (!/^\/start/.test(text)) {
        await tgApi(env, 'sendMessage', { chat_id: cid, text: 'Щоб записати продаж з маркетплейсу, напишіть:\nпродано Absoli 160\nпродано деко Торшер CAPIZZO x2\n\nТоп продажів: топ  (або: топ деко)' });
        return new Response('ok');
      }
    }
    if (!chats(env).length) {
      await tgApi(env, 'sendMessage', { chat_id: u.message.chat.id,
        text: 'Ваш chat id: ' + u.message.chat.id + '\nВнесіть його в Cloudflare як TG_CHAT_ID, щоб отримувати сповіщення про «Покупку частинами».' });
      return new Response('ok');
    }
    await careMessage(env, u.message);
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


/* ---------- «Турбота після покупки»: покупець підписується в боті, бот сам нагадує ---------- */
// Зберігаємо лише chat id, код «Порадь другу» і дату підписки (KV care:<chat>). Відписка — /stop.
const SON_PHONE = '+38 (050) 403 33 44';
// Розвернути матрац — двічі на рік у фіксовані дати: 1 квітня (на літо) і 1 жовтня (на зиму)
const CARE_SEASON = {
  '04-01': '🔄 <b>1 квітня — час розвернути матрац на літо</b>\n\nРозверніть матрац «голова ↔ ноги» (двосторонній — переверніть на літню сторону). Так він зноситься рівномірно і служитиме довше. І заодно виперіть наматрацник.',
  '10-01': '🔄 <b>1 жовтня — час розвернути матрац на зиму</b>\n\nРозверніть матрац «голова ↔ ноги» (двосторонній — переверніть на зимову сторону). Так він зноситься рівномірно і служитиме довше. І заодно виперіть наматрацник.',
};
const CARE_STEPS = [
  { d: 3, k: 'd3', t: '🛏 <b>Як вам новий матрац?</b>\n\nКілька порад на перші дні:\n• дайте матрацу «подихати» 24–48 годин після розпакування — легкий запах піни зникне;\n• тілу потрібно 2–3 тижні, щоб звикнути до нової жорсткості — це нормально;\n• використовуйте наматрацник: він береже матрац і гарантію.\n\nЯкщо щось не так — просто напишіть сюди, менеджер допоможе.' },
  { d: 30, k: 'd30', t: '😴 <b>Минув місяць. Як спиться?</b>\n\nНам дуже важлива ваша думка. Якщо все добре — залиште, будь ласка, короткий відгук: це допомагає іншим людям обрати свій матрац.\n👉 https://doctorson.com.ua/uk/reviews\n\nЯкщо є питання — напишіть сюди.' },
  { d: 365, k: 'd365', t: '🎉 <b>Рік з новим матрацом!</b>\n\nСаме час подумати про подушки: їх радять міняти кожні 1–2 роки. Порадьте нас друзям — ваш кешбек 5% з кожної їхньої покупки (код є на сторінці після замовлення).' },
  { d: 730, k: 'd730', t: '🛌 <b>Два роки разом</b>\n\nПодушки вже варто оновити, а наматрацник — перевірити. Підберемо під ваш матрац: просто напишіть сюди.' },
];
async function careMessage(env, msg) {
  const kv = salesKV(env);
  const cid = String(msg.chat.id), text = String(msg.text || '').trim();
  const m = /^\/start(?:\s+care_?([A-Z0-9]{0,8}))?/i.exec(text);
  if (m && /care/i.test(text)) {
    if (kv) await kv.put('care:' + cid, JSON.stringify({ c: (m[1] || '').toUpperCase(), t: Date.now(), s: [] }));
    await tgApi(env, 'sendMessage', { chat_id: cid, parse_mode: 'HTML', text: '✅ <b>Дякуємо за покупку в Doctor Son!</b>\n\nМи нагадаємо, коли розвернути матрац, підкажемо з доглядом і спитаємо, як вам спиться. Повідомлень буде небагато — лише корисні.\n\nПитання? Пишіть просто сюди або телефонуйте ' + SON_PHONE + '.\nВідписатися: /stop' });
    await tg(env, '🛏 Покупець підписався на «Турботу після покупки»' + (m[1] ? ' (код «Порадь другу»: <code>' + esc(m[1].toUpperCase()) + '</code>)' : '') + (kv ? '' : '\n⚠️ Сховище KV не підключене — нагадування не надсилатимуться.'));
    return;
  }
  if (/^\/stop/i.test(text)) {
    if (kv) await kv.delete('care:' + cid);
    await tgApi(env, 'sendMessage', { chat_id: cid, text: 'Ви відписалися від нагадувань. Гарного сну!' });
    return;
  }
  if (/^\/start/i.test(text)) {
    await tgApi(env, 'sendMessage', { chat_id: cid, text: 'Вітаємо в Doctor Son! Напишіть питання — менеджер відповість. Телефон: ' + SON_PHONE });
    return;
  }
  // будь-яке інше повідомлення клієнта — менеджеру
  let code = '';
  if (kv) { try { code = (JSON.parse(await kv.get('care:' + cid) || '{}').c) || ''; } catch (e) {} }
  const who = [msg.from && msg.from.first_name, msg.from && msg.from.last_name].filter(Boolean).join(' ') + (msg.from && msg.from.username ? ' @' + msg.from.username : '');
  await tg(env, '💬 <b>Повідомлення клієнта в боті</b>\n👤 ' + esc(who || 'без імені') + (code ? ' · код ' + esc(code) : '') + '\n\n' + esc(clean(text || '[не текст]', 1500)) +
    (msg.from && msg.from.username ? '' : '\n\n(Відповісти можна лише якщо клієнт має @username або залишить телефон)'));
  await tgApi(env, 'sendMessage', { chat_id: cid, text: 'Дякуємо! Передали менеджеру — він відповість найближчим часом. Телефон: ' + SON_PHONE });
}
async function careCron(env) {
  const kv = salesKV(env);
  if (!kv || !env.TG_BOT_TOKEN) return;
  let cursor, sent = 0;
  do {
    const page = await kv.list({ prefix: 'care:', cursor });
    for (const k of page.keys) {
      let r; try { r = JSON.parse(await kv.get(k.name) || 'null'); } catch (e) { r = null; }
      if (!r) continue;
      const days = (Date.now() - r.t) / 86400000;
      const today = kyivDate().slice(0, 10), md = today.slice(5);
      let due = CARE_STEPS.filter((x) => days >= x.d && !(r.s || []).includes(x.k));
      const skey = 'r' + today.slice(0, 7);
      if (CARE_SEASON[md] && days >= 14 && !(r.s || []).includes(skey)) due = [{ k: skey, t: CARE_SEASON[md] }];   // у дату сезону — лише нагадування розвернути
      if (!due.length) continue;
      const step = due[due.length - 1];             // якщо пропустили кілька — лише останнє
      const res = await tgApi(env, 'sendMessage', { chat_id: k.name.slice(5), parse_mode: 'HTML', disable_web_page_preview: true, text: step.t + '\n\nВідписатися: /stop' });
      if (res && res.ok === false && res.error_code === 403) { await kv.delete(k.name); continue; }   // клієнт заблокував бота
      r.s = (r.s || []).concat(due.map((x) => x.k));
      await kv.put(k.name, JSON.stringify(r));
      if (++sent >= 200) return;
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
}
async function botName(env, origin) {
  const r = await tgApi(env, 'getMe', {});
  return json({ ok: !!(r && r.ok), username: r && r.result && r.result.username }, 200, origin);
}

/* ---------- Продажі для «Популярних товарів» ---------- */
/* ---------- Пошук клієнтів: Google Оповіщення (RSS) → щоденний список у Telegram (Ігор, 27.12.2026) ---------- */
const LEAD_FEEDS = ['12363923829123294511', '4558874288927313917', '17672045813491771572', '10884482457206392685',
  '17630054514193947307', '16869594148662130046', '17950814620117755415', '14986818191842644399']
  .map((id) => 'https://www.google.com/alerts/feeds/14283848659862220027/' + id);
const LEAD_SKIP = /^(сон|матрац|ортопедические подушки|.*@.*)$/i;   // теми для статей, не для пошуку клієнтів
function unent(t) {
  return String(t || '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&#039;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
}
async function leadItems() {
  const out = [];
  for (const f of LEAD_FEEDS) {
    try {
      const x = await (await fetch(f, { headers: { 'User-Agent': 'Mozilla/5.0 (doctordeco-leads)' } })).text();
      const topic = unent((x.match(/<title>([\s\S]*?)<\/title>/) || [])[1]).replace(/^Google Alert - /, '').replace(/^Оповіщення Google – /, '');
      for (const e of x.split('<entry>').slice(1)) {
        let link = unent((e.match(/<link[^>]*href="([^"]+)"/) || [])[1]);
        const real = /[?&]url=([^&]+)/.exec(link);
        if (real) link = decodeURIComponent(real[1]);
        const title = unent(unent((e.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1]));
        if (title && link && !LEAD_SKIP.test(topic)) out.push({ topic, title, link });
      }
    } catch (e) { /* одне оповіщення не завадить іншим */ }
  }
  return out;
}
async function leadsCron(env) {
  const kv = salesKV(env);
  if (!kv || !env.TG_BOT_TOKEN) return;
  const fresh = [];
  for (const it of await leadItems()) {
    const k = 'lead:' + (await sign(it.link, 'lead')).slice(0, 24);
    if (await kv.get(k)) continue;
    await kv.put(k, '1', { expirationTtl: 60 * 86400 });
    fresh.push(it);
  }
  if (!fresh.length) return;
  const by = {};
  for (const it of fresh) (by[it.topic] = by[it.topic] || []).push(it);
  let msg = '🔎 <b>Нові можливі клієнти (Google Оповіщення): ' + fresh.length + '</b>\n';
  for (const [t, list] of Object.entries(by)) {
    const block = '\n<b>' + esc(t) + '</b>\n' + list.map((i) => '• <a href="' + esc(i.link) + '">' + esc(i.title.slice(0, 140)) + '</a>').join('\n') + '\n';
    if ((msg + block).length > 3800) { await tg(env, msg); msg = ''; }
    msg += block;
  }
  if (msg) await tg(env, msg);
}

/* ---------- Новини ШІ для Claude: YouTube @AIGeniy + Telegram t.me/AIGeniyUkr → KV, /ai-news (щотижневий розбір) ---------- */
async function aiItems(kv) {
  const out = [];
  try {
    const h = await (await fetch('https://t.me/s/AIGeniyUkr', { headers: { 'User-Agent': 'Mozilla/5.0' } })).text();
    for (const b of h.split('class="tgme_widget_message_wrap').slice(1)) {
      const post = (b.match(/data-post="([^"]+)"/) || [])[1];
      const txt = unent(((b.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '').replace(/<br\s*\/?>/g, '\n'));
      const date = (b.match(/datetime="([^"]+)"/) || [])[1] || '';
      if (post && txt) out.push({ src: 'telegram', id: 'tg:' + post, date, title: txt.split('\n')[0].slice(0, 160), text: txt.slice(0, 1500), link: 'https://t.me/' + post });
    }
  } catch (e) { /* ignore */ }
  try {
    let ch = kv ? await kv.get('ai:yt-channel') : null;
    if (!ch) {
      const pg = await (await fetch('https://www.youtube.com/@AIGeniy', { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'uk' } })).text();
      ch = (pg.match(/"(?:channelId|externalId)":"(UC[\w-]{20,})"/) || pg.match(/channel\/(UC[\w-]{20,})/) || [])[1];
      if (ch && kv) await kv.put('ai:yt-channel', ch);
    }
    if (ch) {
      const x = await (await fetch('https://www.youtube.com/feeds/videos.xml?channel_id=' + ch)).text();
      for (const e of x.split('<entry>').slice(1)) {
        const vid = (e.match(/<yt:videoId>([^<]+)/) || [])[1];
        out.push({ src: 'youtube', id: 'yt:' + vid, date: (e.match(/<published>([^<]+)/) || [])[1] || '',
          title: unent((e.match(/<title>([\s\S]*?)<\/title>/) || [])[1]), text: unent((e.match(/<media:description>([\s\S]*?)<\/media:description>/) || [])[1]).slice(0, 1500),
          link: 'https://www.youtube.com/watch?v=' + vid });
      }
    }
  } catch (e) { /* ignore */ }
  return out;
}
async function aiCron(env) {
  const kv = salesKV(env);
  if (!kv) return;
  const list = JSON.parse((await kv.get('ai:list')) || '[]');
  const have = new Set(list.map((i) => i.id));
  for (const it of await aiItems(kv)) if (!have.has(it.id)) { it.seen = new Date().toISOString().slice(0, 10); list.unshift(it); }
  await kv.put('ai:list', JSON.stringify(list.slice(0, 120)));
}

function salesKV(env) { return env.KV || env.TRYON_KV || null; }
const SALES_KEEP_DAYS = 90;

async function recordSales(env, site, items, src) {
  const kv = salesKV(env);
  if (!kv || !items.length) return false;
  const key = 'sales:' + site;
  let list = [];
  try { list = JSON.parse(await kv.get(key) || '[]'); } catch (e) { list = []; }
  const now = Date.now(), from = now - SALES_KEEP_DAYS * 86400000;
  list = list.filter((x) => x[0] >= from);
  items.forEach((i) => list.push([now, clean(i.name, 150), Math.max(1, Math.min(50, parseInt(i.count, 10) || 1)), src]));
  await kv.put(key, JSON.stringify(list.slice(-3000)));
  return true;
}

async function topSales(env, site, days) {
  const kv = salesKV(env);
  if (!kv) return null;
  let list = [];
  try { list = JSON.parse(await kv.get('sales:' + site) || '[]'); } catch (e) { list = []; }
  const from = Date.now() - days * 86400000, agg = {};
  list.filter((x) => x[0] >= from).forEach((x) => {
    const k = x[1].toLowerCase();
    if (!agg[k]) agg[k] = { n: x[1], c: 0, last: 0 };
    agg[k].c += x[2]; agg[k].last = Math.max(agg[k].last, x[0]);
  });
  return Object.values(agg).sort((a, b) => b.c - a.c || b.last - a.last).slice(0, 30);
}

async function popular(url, env, origin) {
  const site = url.searchParams.get('site') === 'deco' ? 'deco' : 'son';
  const days = Math.max(1, Math.min(90, parseInt(url.searchParams.get('days'), 10) || 30));
  const top = await topSales(env, site, days);
  const r = json({ ok: top !== null, site, days, items: top || [] }, 200, origin);
  r.headers.set('Cache-Control', 'public, max-age=300');
  return r;
}

/* «продано Absoli 160», «продано деко Торшер CAPIZZO x2», «+ Gel-Fresh» */
function parseSaleText(text) {
  const m = /^\s*(?:продано|продаж|продала|продав|\+)\s*[:\-]?\s*(.+)$/is.exec(text || '');
  if (!m) return null;
  let t = m[1].trim(), site = 'son';
  const d = /^(деко|deco|doctordeco)\s+/i.exec(t);
  if (d) { site = 'deco'; t = t.slice(d[0].length); }
  t = t.replace(/^(сон|son|doctorson)\s+/i, '');
  let count = 1;
  const c = /\s*(?:[x×х*]\s*(\d{1,2})|(\d{1,2})\s*шт\.?)\s*$/i.exec(t);
  if (c) { count = parseInt(c[1] || c[2], 10) || 1; t = t.slice(0, c.index).trim(); }
  t = t.replace(/^(через|з|із)\s+\S+\s+/i, '').trim();
  if (t.length < 3) return null;
  return { site, items: [{ name: t, count }] };
}

/* ---------- ShopEx360: кожне замовлення з сайту -> CRM ---------- */
// Адреси підключень не секретні; секрети (SHOPEX_SON_SECRET, SHOPEX_DECO_SECRET) Ігор вставляє в Cloudflare сам.
const SHOPEX_HOOK = 'https://shopex360.com/api/v1/stores/998ea6cb-e295-45ac-8bea-523fc26a3bee/external-sales/hooks/';
const SHOPEX_CONN = { son: 'b47748fb-b9ca-49ee-aa05-a4af2b4f95c8', deco: 'e22eb0a8-1914-459b-ad4b-a406dc7724e1' };
const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^\d.,]/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };

async function shopex(env, siteKey, b) {
  const secret = siteKey === 'deco' ? env.SHOPEX_DECO_SECRET : env.SHOPEX_SON_SECRET;
  if (!secret) return 'no_secret';
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 30).map((i) => {
    const q = parseInt(i.count, 10) || 1;
    const id = clean(i.id, 20).replace(/\D/g, '');
    return { product_id: id, sku: id, name: clean(i.name, 200), quantity: q, price: Math.round(num(i.sum) / q) };
  }).filter((i) => i.name);
  if (!items.length) return 'no_items';
  const d = new Date();
  const payload = {
    id: (siteKey === 'deco' ? 'DECO-' : 'SON-') + d.getTime().toString(36).toUpperCase() + '-' + String(b.phone || '').replace(/\D/g, '').slice(-4),
    status: 'нове', name: clean(b.name, 120), phone: clean(b.phone, 30), email: clean(b.email, 120),
    comment: clean(b.details, 1000), total: Math.round(num(b.total)) || items.reduce((a, i) => a + i.price * i.quantity, 0), items,
  };
  const body = JSON.stringify(payload);
  const r = await fetch(SHOPEX_HOOK + SHOPEX_CONN[siteKey], { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-WC-Webhook-Signature': await sign(body, secret) }, body });
  return r.status;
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
    (b.lead ? '📝 <b>Заявка: ' + L(b.lead, 60) + '</b> — ' : b.abandoned ? '🛒 <b>Незавершене замовлення</b> (клієнт не натиснув «Оформити») — ' : '🧾 <b>Нове замовлення</b> — ') + esc(site),
    '👤 ' + L(b.name, 80) + (b.phone ? ', ' + L(b.phone, 30) : '') + (b.email ? ', ' + L(b.email, 80) : ''),
    items,
    b.total ? '💰 Разом: <b>' + L(b.total, 30) + '</b>' : '',
    String(b.details || '').split(/\r?\n/).slice(0, 10).map((x) => L(x, 300)).filter(Boolean).join('\n'),
  ].filter(Boolean);
  await tg(env, lines.join('\n'));
  if (!b.abandoned && !b.lead) {
    const sold = (Array.isArray(b.items) ? b.items : []).slice(0, 30).map((i) => ({ name: i.name, count: i.count })).filter((i) => clean(i.name, 150));
    try { await recordSales(env, /doctordeco/.test(site) ? 'deco' : 'son', sold, 'site'); } catch (e) { console.log('sales', e); }
    try {
      const st = await shopex(env, /doctordeco/.test(site) ? 'deco' : 'son', b);
      if (st !== 'no_secret' && st !== 200 && st !== 201 && st !== 202) await tg(env, '⚠️ ShopEx не прийняв замовлення з ' + esc(site) + ' (' + esc(String(st)) + '). Внесіть його в CRM вручну.');
    } catch (e) { console.log('shopex', e); }
  }
  return json({ ok: true }, 200, origin);
}

/* ---------- «Приміряти у себе»: товар у фото кімнати покупця (Google Gemini) ---------- */
// Фото кімнати ніде не зберігаються: Worker лише передає їх у Gemini і повертає результат.
const TRYON_MODEL = 'gemini-3.1-flash-image'; // Nano Banana 2; змінити можна змінною TRYON_MODEL
const TRYON_PER_IP = 5;      // примірок на одного покупця за добу
const TRYON_PER_DAY = 200;   // примірок на всі сайти за добу (захист рахунку)
const TRYON_IMG_HOSTS = ['doctordeco.com.ua', 'www.doctordeco.com.ua', 'doctorson.com.ua', 'www.doctorson.com.ua'];
const memCount = new Map();

async function tryonBump(env, key, limit) {
  const day = kyivDate().slice(0, 10);
  const k = 'tryon:' + day + ':' + key;
  if (env.TRYON_KV) {
    const n = Number(await env.TRYON_KV.get(k)) || 0;
    if (n >= limit) return false;
    await env.TRYON_KV.put(k, String(n + 1), { expirationTtl: 172800 });
    return true;
  }
  const n = memCount.get(k) || 0;
  if (n >= limit) return false;
  memCount.set(k, n + 1);
  return true;
}

function b64(buf) {
  const a = new Uint8Array(buf); let s = '';
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
  return btoa(s);
}

const TRYON_PLACE = {
  hanging: 'a ceiling pendant lamp / chandelier: hang it from the ceiling',
  table: 'a table lamp: stand it on a suitable table, nightstand or shelf',
  floor: 'a floor lamp: stand it on the floor',
  wall: 'a wall item (wall lamp, painting or mirror): mount it on a wall at a natural height',
  furniture: 'a piece of furniture or decor: place it on the floor or surface where it naturally belongs',
};

async function tryon(req, env, origin) {
  if (!env.GEMINI_API_KEY) return json({ ok: false, error: 'not_configured' }, 503, origin);
  let b;
  try { b = await req.json(); } catch (e) { return json({ ok: false, error: 'bad_json' }, 400, origin); }
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image || ''));
  if (!m || m[2].length > 4500000) return json({ ok: false, error: 'bad_image' }, 400, origin);
  let pu;
  try { pu = new URL(String(b.product_image || '')); } catch (e) { return json({ ok: false, error: 'bad_product' }, 400, origin); }
  if (pu.protocol !== 'https:' || !TRYON_IMG_HOSTS.includes(pu.hostname)) return json({ ok: false, error: 'bad_product' }, 400, origin);
  const ip = req.headers.get('CF-Connecting-IP') || 'x';
  if (!(await tryonBump(env, 'ip:' + ip, TRYON_PER_IP))) return json({ ok: false, error: 'limit' }, 429, origin);
  if (!(await tryonBump(env, 'all', TRYON_PER_DAY))) return json({ ok: false, error: 'limit_all' }, 429, origin);

  const pr = await fetch(pu.toString());
  if (!pr.ok) return json({ ok: false, error: 'product_fetch' }, 502, origin);
  const pType = (pr.headers.get('Content-Type') || 'image/jpeg').split(';')[0];
  const pData = b64(await pr.arrayBuffer());
  const name = clean(b.name, 120);
  const place = TRYON_PLACE[b.kind] || TRYON_PLACE.furniture;
  const prompt =
    'Image 1 is a photo of a customer\'s room. Image 2 is a catalogue photo of the product "' + name + '", ' + place + '. ' +
    'Image 2 may show the product in a showroom or interior, together with walls, a ceiling, coloured lighting, other furniture ' +
    'or several copies of the product: take ONLY the product itself from image 2 and ignore everything else in it. ' +
    'Add a single unit of the product (unless it is clearly sold as a set) into the room photo, photorealistically. ' +
    'Keep the product\'s exact design, shape, colours, materials and proportions; scale it realistically for the room. ' +
    'Match the room\'s perspective, lighting and shadows. Do not change anything else in the room: keep its walls, ceiling, ' +
    'colours and furniture exactly as they are, and do not add any other objects, text or watermarks. Return only the edited photo.';
  const g = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + (env.TRYON_MODEL || TRYON_MODEL) + ':generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts: [
        { text: prompt },
        { inline_data: { mime_type: m[1], data: m[2] } },
        { inline_data: { mime_type: pType, data: pData } },
      ] }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
    }),
  });
  const gj = await g.json().catch(() => ({}));
  const parts = (((gj.candidates || [])[0] || {}).content || {}).parts || [];
  const img = parts.find((x) => x.inlineData || x.inline_data);
  if (!g.ok || !img) {
    console.log('tryon gemini', g.status, JSON.stringify(gj).slice(0, 500));
    return json({ ok: false, error: 'ai', status: g.status }, 200, origin);
  }
  const d = img.inlineData || img.inline_data;
  return json({ ok: true, image: 'data:' + (d.mimeType || d.mime_type || 'image/png') + ';base64,' + d.data }, 200, origin);
}


/* ---------- Чат-консультант Doctor Son (замість Tawk) + «Гарячий відвідувач» — усе в Telegram ---------- */
// Історію розмови тримає браузер покупця і надсилає з кожним питанням; у KV — лише зв'язка
// «повідомлення в Telegram → розмова» (щоб менеджер відповів клієнту реплаєм) і черга відповідей менеджера (2 доби).
const CHAT_MODEL = 'gemini-flash-latest';   // змінити можна змінною CHAT_MODEL
const CHAT_PER_IP = 40, CHAT_PER_DAY = 1500;
const FEEDS = 'https://ikurilo-arch.github.io/doctorson-feeds/np/';
let KNOW = { t: 0, text: '' }, PROD = {};
const WARRANTY = { "lordflex's": '10 років', 'karibian descanso': '3 роки', fdm: '2 роки', silence: '2 роки', brn: '2 роки', jbm: '2 роки', 'emm ukraine': '1 рік', emm: '1 рік' };
const FIRM = { soft: "м'який", medium: 'середній', firm: 'жорсткий' };

async function knowledge() {
  if (KNOW.text && Date.now() - KNOW.t < 3600000) return KNOW.text;
  let lines = [], noship = {};
  try {
    const [c, n] = await Promise.all([fetch(FEEDS + 'compare.json').then((r) => r.json()), fetch(FEEDS + 'noship.json').then((r) => r.json()).catch(() => ({}))]);
    noship = n || {};
    for (const m of Object.values(c.m || {})) {
      const sizes = Object.entries(m.s || {}).filter(([, r]) => r[3] && r[5]).map(([k, r]) => {
        PROD['P' + r[0]] = { n: m.n, s: k, p: Math.round(r[1]), u: r[5] };
        return k + ' ' + Math.round(r[1]) + ' грн' + (r[2] > r[1] ? ' (було ' + Math.round(r[2]) + ')' : '') + ' [P' + r[0] + ']';
      });
      lines.push([m.n, m.b, m.t === 'spring' ? 'пружинний' : 'безпружинний', (m.f || []).map((x) => FIRM[x] || x).join('/'),
        m.h ? 'висота ' + m.h + ' см' : '', m.l ? (m.l >= 999 ? 'навантаження без обмежень' : 'до ' + m.l + ' кг на спальне місце') : '',
        m.w ? 'гарантія ' + m.w + ' міс' : '', m.c || '', (m.mt || []).length ? 'матеріали: ' + [].concat(m.mt).join(', ') : '',
        sizes.length ? 'В НАЯВНОСТІ: ' + sizes.join('; ') : 'зараз немає в наявності'].filter(Boolean).join(' | '));
    }
  } catch (e) { console.log('knowledge', e); }
  const off = Object.entries(noship).filter(([k]) => k !== 'note').map(([k, v]) => k.toUpperCase() + ': ' + [].concat(v).join(', ')).join('; ');
  KNOW = { t: Date.now(), text: 'КАТАЛОГ МАТРАЦІВ (ціни й наявність оновлюються кожні 3 години):\n' + lines.join('\n') + (off ? '\n\nДНІ БЕЗ ВІДВАНТАЖЕНЬ ПОСТАЧАЛЬНИКІВ: ' + off : '') };
  return KNOW.text;
}

let DECO = { t: 0, items: [] };
async function decoItems() {
  if (DECO.items.length && Date.now() - DECO.t < 3600000) return DECO.items;
  try { const j = await fetch(FEEDS + 'deco_index.json').then((r) => r.json()); DECO = { t: Date.now(), items: j.items || [] }; } catch (e) { console.log('deco index', e); }
  return DECO.items;
}
const STOP = new Set(['для', 'дляв', 'або', 'яка', 'який', 'яке', 'які', 'щоб', 'хочу', 'треба', 'потр', 'підб', 'шука', 'можн', 'буду', 'цей', 'цього', 'мене', 'нас', 'вас', 'дуже', 'есть', 'хоче', 'порад', 'ціна', 'скіл', 'купи', 'прив', 'добр', 'день']);
function words(t) {
  return String(t || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-яіїєґ0-9]+/gi, ' ').split(' ')
    .filter((w) => w.length >= 3).map((w) => w.slice(0, 4)).filter((w) => !STOP.has(w));
}
async function decoSearch(text) {
  const items = await decoItems(), q = [...new Set(words(text))];
  if (!q.length) return '';
  const scored = [];
  for (const it of items) {
    const name = words(it[0] + ' ' + it[1]), cat = words(it[2]), par = words(it[6]);
    let sc = 0;
    for (const w of q) sc += cat.includes(w) ? 3 : name.includes(w) ? 2 : par.includes(w) ? 1 : 0;
    if (sc) scored.push([sc + (it[4] > 0 ? 0.5 : 0), it]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  return scored.slice(0, 15).map(([, it]) => {
    const k = 'D' + items.indexOf(it);
    PROD[k] = { n: it[0], s: '', p: Math.round(it[3]), u: it[5] };
    return [it[0], it[1], it[2], it[3] + ' грн', it[4] > 0 ? 'в наявності ' + it[4] + ' шт' : 'під замовлення/уточнити', it[6], '[' + k + ']'].filter(Boolean).join(' | ');
  }).join('\n');
}
const DECO_PHONE = '+38 (050) 403 33 44';
function decoPrompt() {
  return 'Ти — консультант інтернет-магазину DoctorDeco (doctordeco.com.ua): світло (люстри, світильники, торшери, споти), меблі (столи, стільці, банкетки) і декор. ' +
    'Відповідай українською (або мовою клієнта), коротко й по-людськи: 1–4 речення, без markdown-зірочок. Не вигадуй ціни, наявність чи характеристики — бери лише з результатів пошуку нижче; ' +
    'якщо підходящого немає, запропонуй безкоштовний підбір менеджером.\n' +
    'ПОСИЛАННЯ: ніколи не пиши URL. Коли радиш товар, одразу після його назви і ціни постав його код у квадратних дужках з даних нижче, напр. [P123] — клієнт побачить кнопку «відкрити». Код бери лише того самого розміру, про який говориш; максимум 3 коди у відповіді.\n' +
    
    'ФАКТИ: продаж лише онлайн; понад 10 000 товарів у наявності; ми офіційний дилер усіх брендів на сайті. Безкоштовно: підбір товарів, розрахунок освітлення, ' +
    'виїзд на об’єкт у Києві та Харкові (монтаж — платний). Дизайнерам і архітекторам — спеціальні умови. На сторінках світильників і меблів є «Приміряти у себе» — фото товару у вашому інтер’єрі. ' +
    'Оплата частинами monobank до 6 платежів. Доставка по Україні. Телефон: ' + DECO_PHONE + '. Сьогодні: ' + kyivDate().slice(0, 10) + '.\n' +
    'Коли клієнт просить розрахунок освітлення, виїзд, проєкт, опт/знижку — попроси номер телефону. ' +
    'Мітку [MANAGER] додавай ЛИШЕ коли клієнт сам прямо просить менеджера чи дзвінок, залишає телефон, чітко пише, що хоче оформити замовлення, або ти не можеш відповісти. Якщо ти лише пропонуєш оформити — мітку не став. Не проси інших персональних даних.';
}

function chatPrompt() {
  return 'Ти — консультант інтернет-магазину матраців Doctor Son (doctorson.com.ua), Київ. Відповідай українською (або мовою клієнта), ' +
    'коротко й по-людськи: 1–4 речення, без markdown-зірочок. Ніколи не вигадуй ціни, наявність, характеристики чи умови — бери лише з даних нижче; ' +
    'якщо даних немає, скажи, що уточнить менеджер. Пропонуй 1–3 моделі, у яких потрібний клієнту розмір є В НАЯВНОСТІ (див. дані), з ціною саме цього розміру; моделей без наявності цього розміру не пропонуй. Пиши звичайними реченнями, без списків, дефісів і квадратних приміток.\n' +
    'ПОСИЛАННЯ: ніколи не пиши URL. Коли радиш товар, одразу після його назви і ціни постав його код у квадратних дужках з даних нижче, напр. [P123] — клієнт побачить кнопку «відкрити». Код бери лише того самого розміру, про який говориш; максимум 3 коди у відповіді.\n' +
    
    'Для підбору спитай (по одному-два питання): розмір, вагу кожного, хто спатиме, улюблену позу сну, бажану жорсткість, чи є болі в спині. Навантаження на спальне місце має бути не менше ваги людини.\n' +
    'ФАКТИ: продаж лише онлайн, шоурумів немає. Доставка Новою поштою по всій Україні; замовлення до 14:00 у будній день відвантажуємо того ж дня, доставка зазвичай 1–3 дні; ' +
    'у дні без відвантажень постачальника (список нижче) і на вихідних відправка переноситься. Якщо доставка запізнилась — знижка 5% на наступну покупку. ' +
    'Оплата частинами monobank до 6 платежів. Гарантія: Lordflex’s 10 років, Karibian Descanso 3 роки, FDM, Silence, BRN, JBM — 2 роки, EMM — 1 рік. ' +
    'Lordflex’s, якого немає в наявності, можна замовити — строк близько 1 місяця. Програма «Порадь другу»: 5% кешбеку з покупок друзів. Телефон: ' + SON_PHONE + '. Сьогодні: ' + kyivDate().slice(0, 10) + '.\n' +
    'Коли клієнт хоче купити, питає опт/знижку/нестандартний розмір чи скаржиться — попроси номер телефону. ' +
    'Мітку [MANAGER] додавай ЛИШЕ коли клієнт сам прямо просить менеджера чи дзвінок, залишає телефон, чітко пише, що хоче оформити замовлення, або ти не можеш відповісти. Якщо ти лише пропонуєш оформити — мітку не став. Не проси інших персональних даних.';
}

let CHAT_ERR = '';
async function gemini(env, system, history) {
  const contents = history.map((m) => ({ role: m.r === 'u' ? 'user' : 'model', parts: [{ text: m.t }] }));
  // «Думаючі» моделі витрачають ліміт токенів на роздуми — вимикаємо роздуми.
  // Якщо основна модель вичерпала ліміт (429) або недоступна — пробуємо легшу модель.
  const t0 = Date.now();
  const call = (model, thinking) => fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'POST', signal: AbortSignal.timeout(Math.max(3000, Math.min(12000, 25000 - (Date.now() - t0)))), headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents,
      generationConfig: Object.assign({ temperature: 0.4, maxOutputTokens: 3000 }, thinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}) }),
  });
  const models = [env.CHAT_MODEL || CHAT_MODEL, 'gemini-flash-lite-latest', 'gemini-2.5-flash-lite'];
  for (const model of models) {
    if (Date.now() - t0 > 22000) break; // клієнт не чекатиме довше
    let r;
    try {
      r = await call(model, true);
      if (r.status === 400) r = await call(model, false);
    } catch (e) { CHAT_ERR = model + ' timeout'; console.log('chat gemini', CHAT_ERR); continue; }
    const j = await r.json().catch(() => ({}));
    const t = ((((j.candidates || [])[0] || {}).content || {}).parts || []).filter((x) => !x.thought).map((x) => x.text || '').join('').trim();
    if (r.ok && t) { CHAT_ERR = ''; return t; }
    CHAT_ERR = model + ' ' + r.status + ' ' + String(((j.error || {}).status) || ((j.candidates || [])[0] || {}).finishReason || '').slice(0, 40);
    console.log('chat gemini', CHAT_ERR, JSON.stringify(j).slice(0, 300));
    if (r.ok) break; // модель відповіла, але порожньо — інша навряд допоможе
  }
  return '';
}

const PHONE_RE = /(\+?3?8?[\s(-]*0\d{2}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2})/;
async function chat(req, env, origin) {
  let b;
  try { b = await req.json(); } catch (e) { return json({ ok: false, error: 'bad_json' }, 400, origin); }
  const sid = String(b.sid || '');
  if (!/^[a-z0-9]{12,40}$/i.test(sid)) return json({ ok: false, error: 'bad_sid' }, 400, origin);
  const hist = (Array.isArray(b.messages) ? b.messages : []).slice(-20)
    .map((m) => ({ r: m.r === 'u' ? 'u' : m.r === 'm' ? 'm' : 'a', t: clean(m.t, 1500) })).filter((m) => m.t);
  const last = hist[hist.length - 1];
  if (!last || last.r !== 'u') return json({ ok: false, error: 'no_question' }, 400, origin);
  const ip = req.headers.get('CF-Connecting-IP') || 'x';
  if (!(await tryonBump(env, 'chat:' + ip, CHAT_PER_IP)) || !(await tryonBump(env, 'chat:all', CHAT_PER_DAY)))
    return json({ ok: true, reply: 'Дякую! Щоб не чекати, напишіть, будь ласка, ваш номер телефону — менеджер передзвонить. Або телефонуйте ' + SON_PHONE + '.' }, 200, origin);
  const siteTag = /doctordeco/.test(origin) ? 'DoctorDeco' : 'Doctor Son';
  let reply = '', handoff = false; const products = [];
  const deco = /doctordeco/.test(origin);
  if (!b.human && env.GEMINI_API_KEY) {
    const page = clean(b.page, 300);
    let sys;
    if (deco) {
      const found = await decoSearch(hist.filter((m) => m.r === 'u').slice(-3).map((m) => m.t).join(' ') + ' ' + page);
      sys = decoPrompt() + '\n\nРЕЗУЛЬТАТИ ПОШУКУ В КАТАЛОЗІ ЗА ПИТАННЯМ КЛІЄНТА:\n' + (found || '(нічого не знайдено)');
    } else sys = chatPrompt() + '\n\n' + await knowledge();
    reply = await gemini(env, sys + (page ? '\n\nКлієнт зараз на сторінці: ' + page : ''),
      (function (h) { while (h.length && h[0].r !== 'u') h.shift(); return h; })(hist.filter((m) => m.r !== 'm')));
    if (/\[MANAGER\]/i.test(reply)) { handoff = true; reply = reply.replace(/\s*\[MANAGER\]\s*/gi, ' ').trim(); }
    reply = reply.replace(/\[\s*((?:P|D)\d+)\s*\]/gi, (m, k) => { k = k.toUpperCase(); if (PROD[k] && !products.some((x) => x.u === PROD[k].u) && products.length < 3) products.push(PROD[k]); return ''; })
      .replace(/\(?https?:\/\/[^\s)]+\)?/g, '').replace(/\(\s*\)/g, '').replace(/[ \t]+([.,:;!?])/g, '$1').replace(/:\s*\./g, '.').replace(/[ \t]{2,}/g, ' ').trim();
  }
  // Розмір, який назвав клієнт: кнопки лише цього розміру
  const want = (hist.filter((m) => m.r === 'u').map((m) => m.t).join(' ').match(/(\d{2,3})\s*(?:[xх×*]|на)\s*(\d{3})/gi) || []).pop();
  if (want && !deco) {
    const ws = want.match(/(\d{2,3})\D+(\d{3})/), key = ws[1] + '×' + ws[2];
    for (let i = products.length - 1; i >= 0; i--) if (products[i].s && products[i].s !== key) products.splice(i, 1);
  }
  reply = reply.replace(/^\s*[-•*]\s+/gm, '').replace(/\[[^\]]*\]/g, '').replace(/[ \t]+\n/g, '\n').trim();
  const failed = !reply && !b.human;
  if (!reply && !b.human) reply = 'Передаю ваше питання менеджеру — він відповість тут найближчим часом. Можете також залишити номер телефону.';
  const phone = (PHONE_RE.exec(last.t) || [])[1];
  // Клієнт кличе менеджера: спершу чекаємо живу відповідь (30 с), телефон попросить сайт, якщо менеджер мовчить
  const wait = !phone && (handoff || failed);
  if (wait) reply = (reply.split(/(?<=[.!?])\s+/).filter((x) => !/телефон|номер/i.test(x)).join(' ').trim() + '\n\nПідключаю менеджера — він відповість тут, у чаті, протягом хвилини.').trim();
  const cf = req.cf || {};
  // Потрібна дія менеджера — гучне сповіщення з червоним заголовком; решта (бот відповів сам) — без звуку
  const urgent = !!(phone || handoff || b.human || failed);
  const alarm = '🔴🔴🔴 <b><u>ПОТРІБНА ВІДПОВІДЬ МЕНЕДЖЕРА</u></b> 🔴🔴🔴\n';
  const head = (urgent ? alarm : '') + (phone ? '📞 <b>Клієнт залишив телефон: <code>' + esc(phone) + '</code></b>' : handoff ? '🙋 <b>Клієнт просить менеджера</b>' : b.human ? '💬 <b>Клієнт пише менеджеру</b>' : failed ? '⚠️ <b>Бот не зміг відповісти</b>' : '<i>💬 Чат — бот відповів сам</i>') + ' · ' + siteTag +
    '\n🌐 ' + esc(clean(b.page, 200)) + (cf.city ? ' · ' + esc(cf.city) : '') + ' · #c' + sid.slice(0, 6);
  // Коротко: питання клієнта (для заявки — останні 4 репліки клієнта) + стисла відповідь бота
  const short = (t, n) => { t = String(t).replace(/\s+/g, ' '); return t.length > n ? t.slice(0, n) + '…' : t; };
  const body = (phone || handoff) && hist.length > 2
    ? hist.filter((m) => m.r === 'u').slice(-4).map((m) => '👤 ' + esc(short(m.t, 200))).join('\n')
    : '👤 ' + esc(short(last.t, 300));
  const prodTxt = products.map((x) => '• <a href="' + esc(x.u) + '">' + esc(x.n + (x.s ? ' ' + x.s : '')) + '</a> — ' + x.p + ' грн').join('\n');
  const text = head + '\n\n' + body + (reply ? '\n🤖 ' + esc(short(reply, 220)) : '') + (prodTxt ? '\n' + prodTxt : '') +
    (urgent ? '\n\n<b>👉 Як відповісти: проведіть пальцем по цьому повідомленню вліво — внизу з’явиться «У відповідь Doctor Son». Напишіть текст і натисніть ➤ (на комп’ютері: правою кнопкою миші → «Відповісти»). Клієнт побачить відповідь у чаті на сайті.</b>' +
      (wait ? '\n⏱ Якщо не відповісти за 30 секунд, чат попросить у клієнта номер телефону.' : '') : '');
  const kv = salesKV(env);
  for (const id of chats(env)) {
    const r = await tgApi(env, 'sendMessage', { chat_id: id, text: text.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true, disable_notification: !urgent });
    if (kv && r && r.ok) await kv.put('tgm:' + r.result.message_id, sid, { expirationTtl: 172800 });
  }
  return json({ ok: true, reply, products, wait }, 200, origin);
}

async function chatPoll(url, env, origin) {
  const sid = url.searchParams.get('sid') || '';
  const kv = salesKV(env);
  if (!/^[a-z0-9]{12,40}$/i.test(sid) || !kv) return json({ ok: true, items: [] }, 200, origin);
  let q = [];
  try { q = JSON.parse(await kv.get('mq:' + sid) || '[]'); } catch (e) { q = []; }
  const after = Number(url.searchParams.get('after')) || 0;
  return json({ ok: true, items: q.filter((x) => x.ts > after) }, 200, origin);
}

async function managerReply(env, msg) {
  const kv = salesKV(env);
  const rid = msg.reply_to_message && msg.reply_to_message.message_id;
  if (!kv || !rid) return false;
  const sid = await kv.get('tgm:' + rid);
  if (!sid) return false;
  let q = [];
  try { q = JSON.parse(await kv.get('mq:' + sid) || '[]'); } catch (e) { q = []; }
  q.push({ ts: Date.now(), t: clean(msg.text || '', 2000) });
  await kv.put('mq:' + sid, JSON.stringify(q.slice(-30)), { expirationTtl: 172800 });
  await kv.put('tgm:' + msg.message_id, sid, { expirationTtl: 172800 });
  await tgApi(env, 'sendMessage', { chat_id: msg.chat.id, reply_to_message_id: msg.message_id, text: '✅ Надіслано клієнту в чат на сайті' });
  return true;
}

/* «Гарячий відвідувач»: браузер сам рахує перегляди і надсилає один раз за сесію */
async function visit(req, env, origin) {
  let b;
  try { b = await req.json(); } catch (e) { return json({ ok: false }, 400, origin); }
  const ip = req.headers.get('CF-Connecting-IP') || 'x';
  if (!(await tryonBump(env, 'visit:' + ip, 6))) return json({ ok: true }, 200, origin);
  if (/^\s*404\b|не існує|не существует/i.test(String(b.now || ''))) return json({ ok: true }, 200, origin);
  const cf = req.cf || {};
  // боти з дата-центрів (Frankfurt тощо) — не покупці, не шлемо
  if (/amazon|google|microsoft|azure|hetzner|digitalocean|ovh|linode|akamai|vultr|oracle|alibaba|tencent|contabo|leaseweb|m247|datacamp|cloudflare|scaleway|choopa|hosting|server|data ?cent/i.test(String(cf.asOrganization || ''))) return json({ ok: true }, 200, origin);
  const pages = (Array.isArray(b.pages) ? b.pages : []).slice(-12).map((p) => '• ' + esc(clean(p.t, 120)) + (p.s ? ' (' + Math.round(p.s) + ' с)' : ''));
  const why = { cart: '🛒 додав у кошик', views: '👀 переглянув кілька товарів', long: '⏱ довго дивиться товар', back: '🔁 повернувся на сайт', quiz: '🧭 пройшов підбір' }[b.why] || '👀 активний відвідувач';
  await tg(env, '🔥 <b>Гарячий відвідувач</b> ' + (/doctordeco/.test(origin) ? 'DoctorDeco' : 'Doctor Son') + ' — ' + why + '\n' +
    [cf.city, cf.country].filter(Boolean).map(esc).join(', ') + (b.device ? ' · ' + esc(clean(b.device, 20)) : '') +
    (b.ref ? '\nПрийшов з: ' + esc(clean(b.ref, 120)) : '') + (b.visits > 1 ? '\nВізит №' + Math.min(99, parseInt(b.visits, 10) || 1) : '') +
    '\n' + pages.join('\n') + (b.now ? '\n📍 Зараз: ' + esc(clean(b.now, 200)) : ''));
  return json({ ok: true }, 200, origin);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (url.pathname === '/ai-news' && req.method === 'GET') {
      if (url.searchParams.get('refresh')) await aiCron(env);
      const kv = salesKV(env);
      return json({ items: JSON.parse((kv && await kv.get('ai:list')) || '[]') }, 200, origin);
    }
    if (url.pathname === '/leads' && req.method === 'GET') return json({ items: await leadItems() }, 200, origin);
    if (url.pathname === '/health') {
      return json({ ok: !!(env.MONO_STORE_ID && env.MONO_SECRET), telegram: !!env.TG_BOT_TOKEN, chats: chats(env).length, chat: !!env.GEMINI_API_KEY, chat_err: CHAT_ERR || undefined, tryon: !!env.GEMINI_API_KEY, tryon_kv: !!env.TRYON_KV, sales_kv: !!salesKV(env) }, 200, origin);
    }
    if (url.pathname === '/popular' && req.method === 'GET') return popular(url, env, origin);
    if (url.pathname === '/callback' && req.method === 'POST') return callback(req, env);
    if (url.pathname === '/tg' && req.method === 'POST') return telegram(req, env);
    if (url.pathname === '/tg-setup') return tgSetup(req, env);
    if (url.pathname === '/bot' && req.method === 'GET') return botName(env, origin);
    if (url.pathname === '/chat-poll' && req.method === 'GET') return chatPoll(url, env, origin);
    if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405, origin);
    if (!ORIGINS.includes(origin)) return json({ ok: false, error: 'origin' }, 403, origin);
    if (url.pathname === '/tryon') return tryon(req, env, origin);
    if (url.pathname === '/chat') return chat(req, env, origin);
    if (url.pathname === '/visit') return visit(req, env, origin);
    if (!env.MONO_STORE_ID || !env.MONO_SECRET) return json({ ok: false, error: 'not_configured' }, 503, origin);
    if (url.pathname === '/create') return create(req, env, origin);
    if (url.pathname === '/state') return state(req, env, origin);
    if (url.pathname === '/order') return order(req, env, origin);
    return json({ ok: false, error: 'not_found' }, 404, origin);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(careCron(env));
    ctx.waitUntil(leadsCron(env));
    ctx.waitUntil(aiCron(env));
  },
};
