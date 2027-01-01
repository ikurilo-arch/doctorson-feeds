/* Доставка Новою поштою в кошику doctordeco.com.ua і doctorson.com.ua.
 * Підключення (слот коду Tawk.to в адмінці «Інтеграція»):
 *   <script src="https://ikurilo-arch.github.io/doctorson-feeds/np/np-widget.js" defer></script>
 * Міста й відділення беруться напряму з відкритого API Нової пошти (ключ не потрібен).
 *
 * DoctorDeco: у кошику вже є доставка й оплата; скрипт замінює текстове поле «Місто»
 *   для «Нова пошта» на вибір міста та відділення і пише результат у поле city.
 * doctorson: форма замовлення має лише ім'я, email, телефон; скрипт додає блоки
 *   «Доставка» та «Оплата» і передає їх у замовлення в полях city та content (коментар).
 */
(function () {
  'use strict';
  if (window.__npwLoaded) return;  // скрипт підключено двічі — працюємо лише один раз
  window.__npwLoaded = true;
  var API = 'https://api.novaposhta.ua/v2.0/json/';

  function np(method, props) {
    return fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: '', modelName: 'Address', calledMethod: method, methodProperties: props })
    }).then(function (r) { return r.json(); });
  }

  function debounce(fn, ms) {
    var t;
    return function () { var a = arguments, s = this; clearTimeout(t); t = setTimeout(function () { fn.apply(s, a); }, ms); };
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /* ---------- monobank «Покупка частинами» ----------
   * MONO_API — адреса нашого посередника (Cloudflare Worker), де зберігається секрет mono.
   * Поки адреса порожня, оплата частинами на сайтах не показується. */
  var MONO_API = 'https://broad-shape-c597doctor-mono-parts.i-kurilo.workers.dev';
  var MONO_PARTS = [3, 4, 5, 6];
  var NPW_BASE = 'https://ikurilo-arch.github.io/doctorson-feeds/np/';
  var MONO_MIN = 300;
  function monoOn() { return !!MONO_API; }
  function parseSum(t) {
    t = String(t || '').replace(/[\s\u00a0]/g, '').replace(',', '.');
    var m = t.match(/\d+(\.\d+)?/);
    return m ? +m[0] : 0;
  }
  function fmtUAH(x) { return Math.ceil(x).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
  function monoCreate(phone, total, parts) {
    return fetch(MONO_API + '/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: phone, total: total, parts: parts })
    }).then(function (r) { return r.json(); });
  }
  var MONO_SUB = {
    CLIENT_NOT_FOUND: 'Цей номер не знайдено в monobank. Вкажіть номер, до якого привʼязаний ваш monobank.',
    EXCEEDED_SUM_LIMIT: 'Сума перевищує ваш ліміт «Покупки частинами» в monobank. Оберіть менше товарів або інший спосіб оплати.',
    EXISTS_OTHER_OPEN_ORDER: 'У вас уже є незавершена заявка в monobank. Підтвердіть або скасуйте її в застосунку і спробуйте ще раз.',
    PAY_PARTS_ARE_NOT_ACCEPTABLE: 'Така кількість платежів недоступна. Оберіть іншу.',
    NOT_ENOUGH_MONEY_FOR_INIT_DEBIT: 'На картці monobank недостатньо коштів для першого платежу.',
    REJECTED_BY_CLIENT: 'Заявку відхилено в застосунку monobank.',
    CLIENT_PUSH_TIMEOUT: 'Час на підтвердження в застосунку минув. Спробуйте ще раз.',
    RESTRICTED_BY_RISKS: 'monobank не схвалив покупку частинами. Оберіть інший спосіб оплати.',
    FRAUD_REJECTED: 'monobank не схвалив покупку частинами. Оберіть інший спосіб оплати.'
  };
  /* Чекаємо кілька секунд: якщо mono одразу відмовив — не оформлюємо замовлення */
  function monoWait(orderId) {
    var tries = 0;
    return new Promise(function (resolve) {
      (function poll() {
        fetch(MONO_API + '/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ order_id: orderId }) })
          .then(function (r) { return r.json(); })
          .then(function (r) {
            if (r && r.state === 'FAIL') return resolve({ fail: true, sub: r.sub_state });
            if (r && (r.state === 'SUCCESS' || r.sub_state === 'WAITING_FOR_CLIENT' || r.sub_state === 'WAITING_FOR_STORE_CONFIRM')) return resolve({ fail: false });
            if (++tries >= 6) return resolve({ fail: false });
            setTimeout(poll, 1500);
          })
          .catch(function () { resolve({ fail: false }); });
      })();
    });
  }
  function monoErrText(r) {
    if (r && r.sub && MONO_SUB[r.sub]) return MONO_SUB[r.sub];
    if (r && r.message) { for (var k in MONO_SUB) if (r.message.indexOf(k) >= 0) return MONO_SUB[k]; }
    if (!r) return 'Не вдалося звʼязатися з monobank. Спробуйте ще раз або оберіть інший спосіб оплати.';
    if (r.error === 'bad_phone') return 'Вкажіть номер телефону, до якого привʼязаний ваш monobank.';
    if (r.error === 'bad_total') return 'Сума замовлення не підходить для оплати частинами.';
    return 'monobank не прийняв заявку' + (r.message ? ': ' + r.message : '') + '. Оберіть інший спосіб оплати або напишіть нам.';
  }
  /* Блок вибору кількості платежів. getTotal() — сума кошика. */
  function monoSaved() {
    var v = 0; try { v = parseInt(localStorage.getItem('npw_mono_parts'), 10); } catch (e) {}
    return MONO_PARTS.indexOf(v) >= 0 ? v : MONO_PARTS[MONO_PARTS.length - 1];
  }
  function plat(n) { return n + (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? ' платежі' : ' платежів'); }
  function monoSave(n) { try { localStorage.setItem('npw_mono_parts', String(n)); } catch (e) {} }
  var PAW = '<svg viewBox="0 0 64 64" aria-hidden="true"><ellipse cx="14" cy="27" rx="6" ry="8" transform="rotate(-20 14 27)"/>' +
    '<ellipse cx="25" cy="15" rx="6.5" ry="8.5"/><ellipse cx="39" cy="15" rx="6.5" ry="8.5"/>' +
    '<ellipse cx="50" cy="27" rx="6" ry="8" transform="rotate(20 50 27)"/>' +
    '<path d="M32 30c-8 0-17 10-17 18 0 6 5 9 10 8 3-.6 5-2 7-2s4 1.4 7 2c5 1 10-2 10-8 0-8-9-18-17-18z"/></svg>';
  function makeMonoBox(getTotal, onChange) {
    var box = el('div', 'npw-mono');
    var title = el('div', 'npw-mono-t'); title.innerHTML = PAW + 'Кількість платежів:';
    var row = el('div', 'npw-mono-row');
    var info = el('div', 'npw-mono-i', 'Після оформлення підтвердіть покупку в застосунку monobank — прийде повідомлення.');
    var status = el('div', 'npw-mono-s');
    box.appendChild(title); box.appendChild(row); box.appendChild(info); box.appendChild(status);
    var sel = monoSaved();
    var btns = MONO_PARTS.map(function (n) {
      var b = el('button', 'npw-mono-b'); b.type = 'button';
      b.addEventListener('click', function () { sel = n; monoSave(n); refresh(); if (onChange) onChange(); });
      row.appendChild(b);
      return { n: n, b: b };
    });
    function refresh() {
      var t = getTotal();
      btns.forEach(function (x) {
        x.b.textContent = x.n + ' × ' + fmtUAH(t / x.n) + ' ₴';
        x.b.classList.toggle('on', x.n === sel);
      });
    }
    refresh();
    return {
      box: box, refresh: refresh,
      parts: function () { return sel; },
      perMonth: function () { return fmtUAH(getTotal() / sel); },
      status: function (t, err) { status.textContent = t || ''; status.style.color = err ? '#d33' : ''; status.style.display = t ? 'block' : 'none'; }
    };
  }

  function css() {
    if (document.getElementById('npw-style')) return;
    var st = el('style');
    st.id = 'npw-style';
    st.textContent =
      '.npw{position:relative;width:100%;margin-bottom:12px}#delivery_2 .npw.cart-input-wrap{margin-bottom:18px}' +
      '.npw-qc{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px}.npw-qc button{padding:5px 11px;border:1px solid #bbb;border-radius:16px;background:#fff;color:#222;font-size:13px;cursor:pointer}' +
      '.npw-qc button:hover{border-color:#C5B584;background:#faf7ee}.npw-call{display:flex;gap:8px;align-items:flex-start;margin:4px 0 12px;font-size:14px;cursor:pointer}.npw-call input{margin-top:3px}' +
      '.npw-bunote{margin:0 0 12px;padding:10px 12px;border-radius:10px;background:#f6f1e1;border:1px solid #C5B584;color:#222;font-size:14px}' +
      '.npw label{display:block;font-size:14px;margin-bottom:6px}' +
      '.npw input{width:100%;box-sizing:border-box}' +
      '.npw-list{position:absolute;left:0;right:0;top:100%;z-index:50;background:#fff;border:1px solid #C5B584;' +
      'max-height:280px;overflow-y:auto;display:none;box-shadow:0 6px 18px rgba(0,0,0,.12)}' +
      '.npw-list div{color:#111 !important;opacity:1 !important;padding:9px 12px;cursor:pointer;font-size:14px;line-height:1.35;border-bottom:1px solid #f1ede2}' +
      '.npw-list div:hover,.npw-list div.act{background:#f6f2e6}' +
      '.npw-list .npw-empty{cursor:default;color:#666 !important}' +
      '.npw-err{color:#d33;font-size:13px;margin-top:6px;display:none}' +
      '.npw-done{font-size:13px;color:#4a7d3a;margin-top:6px;display:none}' +
      /* doctorson */
      '.npw-son{margin-top:28px}.npw-son .order__form-title{margin:22px 0 14px}' +
      '.npw-opt{display:flex;align-items:flex-start;gap:10px;margin:0 0 12px;cursor:pointer;font-size:15px;line-height:1.35}' +
      '.npw-opt input{margin-top:3px;width:18px;height:18px;flex:0 0 18px;accent-color:#1f3c88}' +
      '.npw-opt small{display:block;color:#777;font-size:13px}' +
      '.npw-sub{margin:4px 0 16px 28px}' +
      '.npw-son .npw input,.npw-son .npw-text,.npw-son textarea{width:100%;box-sizing:border-box;padding:12px 14px;' +
      'border:1px solid #d6d6d6;border-radius:6px;font-size:15px;font-family:inherit;background:#fff}' +
      '.npw-son textarea{min-height:80px;resize:vertical}' +
      '.npw-son .npw-list{border-color:#1f3c88}.npw-son .npw-list div:hover,.npw-son .npw-list div.act{background:#eef2fb}' +
      '.npw-son .npw-err{font-size:14px}' +
      '.npw-mono{margin:6px 0 16px 28px}.npw-mono-t{font-size:14px;margin-bottom:8px}' +
      '.npw-mono-row{display:flex;flex-wrap:wrap;gap:8px}' +
      '.npw-mono-b{padding:9px 12px;border:1px solid #c9c9c9;border-radius:6px;background:#fff;color:#111;font-size:14px;cursor:pointer;font-family:inherit}' +
      '.npw-mono-b.on{border-color:#111;background:#111;color:#fff}.npw-son .npw-mono-b.on{border-color:#1f3c88;background:#1f3c88}' +
      '.npw-mono-i{font-size:13px;color:#888;margin-top:8px}.npw-mono-s{font-size:14px;margin-top:8px;display:none}' +
      '.npw-phone-note{font-size:12px;opacity:.65;margin:-4px 0 12px;line-height:1.35}' +
      '.good-page-title-price{flex-wrap:wrap}.good-page-title-price>.npw-mono-badge{flex:0 0 100%;order:9}' +
      '.npw-mono-badge{clear:both;float:none;width:fit-content;max-width:100%;box-sizing:border-box;margin:12px 0 14px;padding:14px 18px;' +
      'border-radius:16px;line-height:1.2;font-family:inherit;background:#f4f4f4;border:1px solid #e3e3e3;color:#111}' +
      '.npw-mb-top{display:flex;align-items:center;gap:14px}.npw-mb-paw{width:34px;height:34px;flex:0 0 34px;fill:#111}' +
      '.npw-mc-sum{font-size:26px;font-weight:700;white-space:nowrap}.npw-mc-n{font-size:14px;opacity:.75;white-space:nowrap}' +
      '.npw-mc-l{font-size:13px;color:#666;border-left:1px solid rgba(0,0,0,.15);padding-left:14px}' +
      '.npw-mb-row{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}' +
      '.npw-mb-c{padding:6px 12px;border-radius:20px;border:1px solid #c9c9c9;background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer;line-height:1.2}' +
      '.npw-mb-c:hover{border-color:#111}.npw-mb-c.on{background:#111;border-color:#111;color:#fff}' +
      '.npw-mono-badge.son{background:#121212;border-color:#C5B584;color:#fff}.npw-mono-badge.son .npw-mb-paw{fill:#C5B584}' +
      '.npw-mono-badge.son .npw-mc-l{color:#C5B584;border-left-color:rgba(197,181,132,.4)}' +
      '.npw-mono-badge.son .npw-mb-c{border-color:#555;color:#ddd}.npw-mono-badge.son .npw-mb-c:hover{border-color:#C5B584}' +
      '.npw-mono-badge.son .npw-mb-c.on{background:#C5B584;border-color:#C5B584;color:#0a0a0a}' +
      '.npw-mono .npw-mono-t svg{width:18px;height:18px;vertical-align:-3px;margin-right:6px;fill:currentColor}';
    document.head.appendChild(st);
  }

  /* Поле з випадаючим списком підказок */
  function makeField(labelText, placeholder, inputClass) {
    var box = el('div', 'npw');
    var label = el('label', 'cart-input-name', labelText);
    var input = el('input', 'npw-input ' + (inputClass || ''));
    input.type = 'text'; input.autocomplete = 'off'; input.placeholder = placeholder;
    var list = el('div', 'npw-list');
    box.appendChild(label); box.appendChild(input); box.appendChild(list);
    var items = [], onPick = null, active = -1;

    function render(arr, emptyText) {
      items = arr; active = -1;
      list.innerHTML = '';
      if (!arr.length) list.appendChild(el('div', 'npw-empty', emptyText || 'Нічого не знайдено'));
      arr.forEach(function (it, i) {
        var d = el('div', null, it.label);
        d.addEventListener('mousedown', function (ev) { ev.preventDefault(); pick(i); });
        list.appendChild(d);
      });
      list.style.display = 'block';
    }
    function pick(i) {
      var it = items[i]; if (!it) return;
      input.value = it.label; list.style.display = 'none';
      if (onPick) onPick(it);
    }
    input.addEventListener('keydown', function (ev) {
      var n = list.querySelectorAll('div:not(.npw-empty)');
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault(); if (!n.length) return;
        active = (active + (ev.key === 'ArrowDown' ? 1 : -1) + n.length) % n.length;
        n.forEach(function (x, k) { x.classList.toggle('act', k === active); });
        n[active].scrollIntoView({ block: 'nearest' });
      } else if (ev.key === 'Enter') {
        ev.preventDefault(); if (list.style.display === 'block' && active >= 0) pick(active);
      } else if (ev.key === 'Escape') { list.style.display = 'none'; }
    });
    input.addEventListener('blur', function () { setTimeout(function () { list.style.display = 'none'; }, 150); });
    return { box: box, input: input, render: render, hide: function () { list.style.display = 'none'; },
      onPick: function (f) { onPick = f; } };
  }

  /* Вибір міста (і за потреби відділення). onChange(state) викликається при кожній зміні. */
  function makePicker(opts) {
    var withWh = opts.withWarehouse;
    var city = makeField(opts.cityLabel || 'Місто *', 'Почніть вводити назву міста', opts.inputClass);
    var wh = withWh ? makeField(opts.whLabel || 'Відділення або поштомат *', 'Спочатку оберіть місто', opts.inputClass) : null;
    var err = el('div', 'npw-err');
    var done = el('div', 'npw-done');
    var last = wh || city;
    last.box.appendChild(err); last.box.appendChild(done);
    if (wh) wh.input.disabled = true;

    var state = { city: null, wh: null };
    function changed() { if (opts.onChange) opts.onChange(state); }
    // API Нової пошти недоступне — дозволяємо вписати місто/відділення вручну, щоб не блокувати замовлення
    function npDown() { window.__npwNpDown = true; if (wh) { wh.input.disabled = false; wh.input.placeholder = 'Номер відділення або адреса поштомату'; } }

    var reqId = 0;
    city.input.addEventListener('input', debounce(function () {
      state.city = null; state.wh = null;
      if (wh && !window.__npwNpDown) { wh.input.value = ''; wh.input.disabled = true; wh.input.placeholder = 'Спочатку оберіть місто'; }
      changed();
      var q = city.input.value.trim();
      if (q.length < 2) { city.hide(); return; }
      var my = ++reqId;
      np('searchSettlements', { CityName: q, Limit: '20', Page: '1' }).then(function (r) {
        if (my !== reqId) return;
        var a = (r && r.data && r.data[0] && r.data[0].Addresses) || [];
        city.render(a.filter(function (x) { return !withWh || (x.Warehouses > 0 && x.DeliveryCity); })
          .map(function (x) { return { label: x.Present, ref: x.DeliveryCity }; }));
      }).catch(function () { npDown(); city.render([], 'Нова пошта не відповідає — впишіть місто й відділення вручну'); });
    }, 250));

    function chooseCity(it) {
      state.city = it; state.wh = null;
      if (wh) {
        wh.input.disabled = false; wh.input.value = '';
        wh.input.placeholder = 'Номер відділення або вулиця';
        loadWh(''); wh.input.focus();
      }
      changed();
    }
    city.onPick(chooseCity);
    /* Швидкий вибір великих міст — один дотик замість набору */
    if (withWh) {
      var qc = el('div', 'npw-qc');
      ['Київ', 'Харків', 'Дніпро', 'Одеса', 'Львів'].forEach(function (n) {
        var b = el('button', null, n); b.type = 'button';
        b.onclick = function () {
          city.input.value = n; city.hide();
          np('searchSettlements', { CityName: n, Limit: '5', Page: '1' }).then(function (r) {
            var a = ((r && r.data && r.data[0] && r.data[0].Addresses) || []).filter(function (x) { return x.Warehouses > 0 && x.DeliveryCity; });
            var x = a.filter(function (x) { return x.MainDescription === n; })[0] || a[0];
            if (!x) { city.input.dispatchEvent(new Event('input')); return; }
            city.input.value = x.Present; chooseCity({ label: x.Present, ref: x.DeliveryCity });
          }).catch(function () { npDown(); });
        };
        qc.appendChild(b);
      });
      city.input.parentNode.insertBefore(qc, city.input);
    }

    var whReq = 0;
    function loadWh(q) {
      if (!state.city || !wh) return;
      var my = ++whReq;
      np('getWarehouses', { CityRef: state.city.ref, FindByString: q, Limit: '50', Page: '1' }).then(function (r) {
        if (my !== whReq) return;
        var a = (r && r.data) || [];
        a.sort(function (x, y) { return (+x.Number || 0) - (+y.Number || 0); });
        wh.render(a.map(function (x) { return { label: x.Description, ref: x.Ref }; }));
      }).catch(function () { npDown(); wh.render([], 'Нова пошта не відповідає — впишіть відділення вручну'); });
    }
    if (wh) {
      wh.input.addEventListener('input', debounce(function () { state.wh = null; changed(); loadWh(wh.input.value.trim()); }, 250));
      wh.input.addEventListener('focus', function () { if (state.city && !state.wh) loadWh(wh.input.value.trim()); });
      wh.onPick(function (it) { state.wh = it; changed(); });
    }

    return {
      city: city, wh: wh, state: state,
      restore: function (st, typed) {
        if (st && st.city && st.city.ref) {
          state.city = st.city; city.input.value = st.city.label;
          if (wh) {
            wh.input.disabled = false; wh.input.placeholder = 'Номер відділення або вулиця';
            if (st.wh && st.wh.ref) { state.wh = st.wh; wh.input.value = st.wh.label; }
          }
        } else if (typed) city.input.value = typed;
      },
      text: function () {
        var v = state.city ? state.city.label : city.input.value.trim();
        if (state.wh) v += '; Нова пошта: ' + state.wh.label;
        else if (wh && window.__npwNpDown && wh.input.value.trim()) v += '; Нова пошта (вручну): ' + wh.input.value.trim();
        return v;
      },
      showDone: function (t) { done.textContent = t || ''; done.style.display = t ? 'block' : 'none'; if (t) err.style.display = 'none'; },
      error: function (t) {
        err.textContent = t; err.style.display = 'block';
        var f = (wh && state.city) ? wh.input : city.input;
        f.focus(); city.box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      },
      hideError: function () { err.style.display = 'none'; }
    };
  }

  /* ---------- DoctorDeco ---------- */
  function initDeco() {
    var block = document.getElementById('delivery_2');
    var form = document.getElementById('order_form');
    if (!block || !form) return;
    var target = block.querySelector('input[name="city"]');
    if (!target || block.querySelector('.npw')) return;
    css();

    var wrap = target.closest('.cart-input-wrap') || target.parentNode;
    wrap.style.display = 'none';

    var p = makePicker({
      withWarehouse: true, inputClass: 'cart-input',
      onChange: function (s) {
        target.value = p.text();
        p.showDone(s.wh ? '✓ Доставка: ' + target.value : '');
      }
    });
    p.city.box.classList.add('cart-input-wrap');
    p.wh.box.classList.add('cart-input-wrap');
    wrap.parentNode.insertBefore(p.city.box, wrap);
    wrap.parentNode.insertBefore(p.wh.box, wrap);

    /* «Не передзвонюйте» — дописуємо в коментар замовлення при натисканні «Оформити» */
    var oc = document.getElementById('order_comment');
    if (oc && !form.querySelector('.npw-call')) {
      var callLab = el('label', 'npw-call'), noCall = el('input'); noCall.type = 'checkbox';
      callLab.appendChild(noCall); callLab.appendChild(el('span', null, 'Не передзвонюйте — одразу збирайте й відправляйте замовлення'));
      (oc.closest('.cart-input-wrap') || oc).before(callLab);
      var MARK = 'НЕ ПЕРЕДЗВОНЮВАТИ — одразу відправити. ';
      document.addEventListener('click', function (ev) {
        if (!(ev.target && ev.target.closest && ev.target.closest('#do_order_btn'))) return;
        oc.value = oc.value.replace(MARK, '');
        if (noCall.checked) oc.value = MARK + oc.value;
      }, true);
    }

    /* Не даємо оформити замовлення з доставкою НП без вибраного відділення */
    function guard(ev) {
      var t = ev.target;
      if (ev.type === 'click' && !(t && t.closest && t.closest('#do_order_btn'))) return;
      if (ev.type === 'submit' && t !== form) return;
      var npRadio = document.getElementById('new_post');
      if (!npRadio || !npRadio.checked || p.state.wh || (window.__npwNpDown && p.city.input.value.trim() && (!p.wh || p.wh.input.value.trim()))) return;
      ev.preventDefault(); ev.stopImmediatePropagation();
      p.error(p.state.city ? 'Оберіть відділення або поштомат зі списку' : 'Оберіть місто та відділення Нової пошти зі списку');
    }
    document.addEventListener('click', guard, true);
    document.addEventListener('submit', guard, true);
  }

  /* ---------- doctorson ---------- */
  var SON_DELIVERY = [
    { id: 'np', label: 'Нова пошта — відділення або поштомат' },
    { id: 'door', label: 'Адресна доставка до дверей', note: 'Безкоштовно по всій Україні' }
  ];
  var SON_PAYMENT = [
    { id: 'cod', label: 'Оплата при отриманні', note: 'Готівкою або карткою' },
    { id: 'card', label: 'Онлайн карткою Visa / MasterCard', note: 'Менеджер надішле посилання на оплату' },
    { id: 'invoice', label: 'Безготівковий розрахунок', note: 'Рахунок для ФОП / ТОВ' }
  ];

  function radioGroup(name, options, checkedId) {
    var box = el('div');
    options.forEach(function (o) {
      var lab = el('label', 'npw-opt');
      var r = el('input'); r.type = 'radio'; r.setAttribute('data-npw', name); r.value = o.id;
      r.name = 'npw_' + name; /* без класу js_form__radio — сайт сам його не відправляє */
      if (o.id === checkedId) r.checked = true;
      var span = el('span', null, o.label);
      if (o.note) span.appendChild(el('small', null, o.note));
      lab.appendChild(r); lab.appendChild(span);
      box.appendChild(lab);
      o.radio = r; o.wrap = lab;
    });
    return box;
  }

  function initSon() {
    var form = document.querySelector('form.js_form[data-form="order"]');
    if (!form || form.querySelector('.npw-son')) return;
    css();
    var host = form.querySelector('.js_order__form') || form;

    var sec = el('div', 'order__form-wrapper npw-son');
    sec.appendChild(el('div', 'order__form-title', 'Доставка'));
    var dGroup = radioGroup('delivery', SON_DELIVERY, 'np');
    sec.appendChild(dGroup);

    /* Нова пошта: місто + відділення */
    var npSub = el('div', 'npw-sub');
    var npP = makePicker({ withWarehouse: true, inputClass: 'npw-text', onChange: sync });
    npSub.appendChild(npP.city.box); npSub.appendChild(npP.wh.box);
    SON_DELIVERY[0].wrap.after(npSub);

    /* Адресна доставка: місто + адреса */
    var doorSub = el('div', 'npw-sub');
    var doorP = makePicker({ withWarehouse: false, inputClass: 'npw-text', onChange: sync });
    var addrBox = el('div', 'npw');
    addrBox.appendChild(el('label', null, 'Вулиця, будинок, квартира *'));
    var addr = el('input', 'npw-text'); addr.type = 'text'; addr.placeholder = 'Наприклад: вул. Шевченка, 10, кв. 5';
    addr.addEventListener('input', sync);
    addrBox.appendChild(addr);
    var addrErr = el('div', 'npw-err'); addrBox.appendChild(addrErr);
    doorSub.appendChild(doorP.city.box); doorSub.appendChild(addrBox);
    SON_DELIVERY[1].wrap.after(doorSub);

    sec.appendChild(el('div', 'order__form-title', 'Оплата'));
    if (monoOn() && !SON_PAYMENT.some(function (x) { return x.id === 'mono'; })) {
      SON_PAYMENT.push({ id: 'mono', label: 'Покупка частинами monobank', note: 'Від 3 до 6 платежів, оформлення в застосунку monobank' });
    }
    sec.appendChild(radioGroup('payment', SON_PAYMENT, 'cod'));
    var totEl = form.querySelector('.js_order__result-val');
    var monoBox = null, monoRef = '';
    if (monoOn()) {
      monoBox = makeMonoBox(function () { return parseSum(totEl && totEl.textContent); }, function () { sync(); });
      SON_PAYMENT[SON_PAYMENT.length - 1].wrap.after(monoBox.box);
    }

    var callLab = el('label', 'npw-call'); var noCall = el('input'); noCall.type = 'checkbox';
    callLab.appendChild(noCall); callLab.appendChild(el('span', null, 'Не передзвонюйте — одразу збирайте й відправляйте замовлення'));
    noCall.addEventListener('change', sync);
    sec.appendChild(callLab);
    var bun = npwBundle(), bunNote = null;
    var giftNote = el('div', 'npw-bunote'); giftNote.style.display = 'none';
    giftNote.innerHTML = '🎁 <b>Подарунок за покупку на сайті</b>: наматрацник-протектор FDM Protector 3D розміру вашого матраца — покладемо в ту саму коробку.';
    sec.appendChild(giftNote);
    loadGift(function () { noCall.dispatchEvent(new Event('change')); });
    if (bun) { bunNote = el('div', 'npw-bunote'); bunNote.innerHTML = '🎁 <b>Комплект −7%</b>: знижка ' + bun.disc.toLocaleString('uk-UA') + ' ₴ — менеджер врахує її в підсумку при підтвердженні замовлення.'; sec.appendChild(bunNote); }

    var cBox = el('div', 'npw');
    var comment = el('textarea'); comment.placeholder = 'Коментар до замовлення (необовʼязково)';
    comment.addEventListener('input', sync);
    cBox.appendChild(comment);
    sec.appendChild(cBox);

    /* Приховані поля, які сайт відправить разом із замовленням */
    var hCity = el('input', 'js_form__input'); hCity.type = 'hidden'; hCity.name = 'city';
    var hContent = el('input', 'js_form__input'); hContent.type = 'hidden'; hContent.name = 'content';
    sec.appendChild(hCity); sec.appendChild(hContent);

    host.appendChild(sec);
    var zeroErr = el('div', 'npw-err', 'У кошику є товар без ціни (0 грн). Поверніться в кошик, видаліть його та додайте товар із вибраним розміром.');
    var btn = form.querySelector('.js_form__submit');
    if (btn) btn.after(zeroErr); else sec.appendChild(zeroErr);

    var restoring = true;
    function chosen(list) {
      for (var i = 0; i < list.length; i++) if (list[i].radio.checked) return list[i];
      return list[0];
    }
    function sync() {
      var d = chosen(SON_DELIVERY), pay = chosen(SON_PAYMENT);
      npSub.style.display = d.id === 'np' ? 'block' : 'none';
      doorSub.style.display = d.id === 'door' ? 'block' : 'none';
      var where = '';
      if (d.id === 'np') where = npP.text();
      else if (d.id === 'door') where = [doorP.text(), addr.value.trim()].filter(Boolean).join(', ');
      hCity.value = where;
      var payText = pay.label;
      if (pay.id === 'mono' && monoBox) {
        payText += ' — ' + monoBox.parts() + ' платежів по ' + monoBox.perMonth() + ' грн' + (monoRef ? '; заявка mono ' + monoRef : '');
      }
      if (monoBox) monoBox.box.style.display = pay.id === 'mono' ? 'block' : 'none';
      var lines = ['Доставка: ' + d.label + (where ? ' — ' + where : ''), 'Оплата: ' + payText];
      lines.push(noCall.checked ? 'Підтвердження: НЕ передзвонювати — одразу відправити' : 'Підтвердження: передзвонити');
      var b = npwBundle();
      if (b) lines.push('🎁 КОМПЛЕКТ −7%: ' + b.names.join(' + ') + ' — знижка ' + b.disc + ' грн (врахувати в сумі!)');
      if (bunNote) bunNote.style.display = b ? '' : 'none';
      var gf = npwGift();
      if (gf) lines.push('🎁 ПОДАРУНОК (покупка на сайті): наматрацник FDM Protector 3D розміру матраца «' + gf.name + '» — постачальнику покласти в коробку');
      giftNote.style.display = gf ? '' : 'none';
      if (comment.value.trim()) lines.push('Коментар: ' + comment.value.trim());
      hContent.value = lines.join('\n');
      npP.showDone(d.id === 'np' && npP.state.wh ? '✓ ' + where : '');
      if (addr.value.trim()) addrErr.style.display = 'none';
      save();
    }
    sec.addEventListener('change', function (ev) { if (ev.target.getAttribute('data-npw')) sync(); });

    /* Запамʼятовуємо введене, щоб після редагування кошика нічого не зникало */
    var KEY = 'npw_son_form';
    restoring = true;
    function siteInput(n) { return form.querySelector('input[name="' + n + '"]'); }
    function save() {
      if (restoring) return;
      try {
        var o = { d: chosen(SON_DELIVERY).id, pay: chosen(SON_PAYMENT).id, np: npP.state, door: doorP.state,
          doorTyped: doorP.city.input.value, addr: addr.value, comment: comment.value };
        ['name', 'email', 'phone'].forEach(function (n) { var i = siteInput(n); if (i) o[n] = i.value; });
        sessionStorage.setItem(KEY, JSON.stringify(o));
      } catch (e) {}
    }
    try {
      var sv = JSON.parse(sessionStorage.getItem(KEY) || 'null');
      if (sv) {
        ['name', 'email', 'phone'].forEach(function (n) {
          var i = siteInput(n);
          if (i && sv[n] && !i.value) { i.value = sv[n]; i.dispatchEvent(new Event('input', { bubbles: true })); }
        });
        SON_DELIVERY.forEach(function (x) { if (x.id === sv.d) x.radio.checked = true; });
        SON_PAYMENT.forEach(function (x) { if (x.id === sv.pay) x.radio.checked = true; });
        npP.restore(sv.np); doorP.restore(sv.door, sv.doorTyped);
        addr.value = sv.addr || ''; comment.value = sv.comment || '';
      }
    } catch (e) {}
    restoring = false;
    form.addEventListener('input', function () { setTimeout(save, 0); });
    sync();

    /* Перевірка перед відправкою */
    form.addEventListener('click', function (ev) {
      if (!(ev.target.closest && ev.target.closest('.js_form__submit'))) return;
      sync();
      var d = chosen(SON_DELIVERY), bad = false;
      if (d.id === 'np' && !npP.state.wh && !(window.__npwNpDown && npP.city.input.value.trim() && npP.wh.input.value.trim())) {
        bad = true;
        npP.error(npP.state.city ? 'Оберіть відділення або поштомат зі списку' : 'Оберіть місто та відділення Нової пошти зі списку');
      } else if (d.id === 'door') {
        if (!doorP.state.city && !doorP.city.input.value.trim()) { bad = true; doorP.error('Вкажіть місто'); }
        else if (!addr.value.trim()) {
          bad = true; addrErr.textContent = 'Вкажіть адресу доставки'; addrErr.style.display = 'block'; addr.focus();
        }
      }
      var tot = form.querySelector('.js_order__result-val');
      if (!bad && tot && (+tot.textContent.replace(/\D/g, '') || 0) === 0) {
        bad = true; zeroErr.style.display = 'block';
        zeroErr.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      if (!bad && monoBox && chosen(SON_PAYMENT).id === 'mono' && !monoRef) {
        ev.preventDefault(); ev.stopImmediatePropagation();
        var ph = (form.querySelector('input[name="phone"]') || {}).value || '';
        var nm = ((form.querySelector('input[name="name"]') || {}).value || '').trim();
        if (ph.replace(/\D/g, '').length !== 12 || !nm) {
          monoBox.status('Спочатку вкажіть імʼя та номер телефону, до якого привʼязаний monobank.', true);
          return;
        }
        if (form.__npwBusy) return;
        form.__npwBusy = true;
        monoBox.status('Створюємо заявку в monobank…');
        monoCreate(ph, parseSum(totEl && totEl.textContent), [monoBox.parts()]).then(function (r) {
          form.__npwBusy = false;
          if (!r || !r.ok) { monoBox.status(monoErrText(r), true); return; }
          form.__npwBusy = true;
          monoBox.status('Надсилаємо запит у застосунок monobank…');
          monoWait(r.order_id).then(function (w) {
            form.__npwBusy = false;
            if (w.fail) { monoBox.status(monoErrText(w), true); return; }
            monoRef = r.store_order_id; sync();
            monoBox.status('✓ Заявку надіслано. Підтвердіть покупку в застосунку monobank.');
            var b = form.querySelector('.js_form__submit'); if (b) b.click();
          });
        }).catch(function () { form.__npwBusy = false; monoBox.status(monoErrText(null), true); });
        return;
      }
      if (bad) { ev.preventDefault(); ev.stopImmediatePropagation(); }
    }, true);
  }


  /* ---------- doctorson: картка товару з розмірами ----------
   * На «загальній» картці (ціна «Від … до …») кнопка «Купити» сайту додає в кошик
   * саму загальну картку з ціною 0, навіть після вибору розміру. Виправляємо:
   * при виборі розміру підставляємо id вибраного варіанта, а без розміру не даємо купити. */
  function initSonProduct() {
    var sizes = document.querySelector('.good-page__sizes');
    var priceBox = document.querySelector('.good-page__price');
    if (!sizes || !priceBox || window.__npwSizes) return;
    window.__npwSizes = true;
    css();
    function mainInputs() {   // поля самого товару, без карток «Популярне» тощо
      return [].filter.call(document.querySelectorAll('input[name="good_id"]'), function (x) { return !x.closest('.good, .npw-recs, .npw-rv'); });
    }
    var first = mainInputs()[0];
    var currentId = first ? first.value : null;
    var isParent = !!priceBox.querySelector('.price_range');
    var chosen = !isParent;
    var msg = el('div', 'npw-err', 'Оберіть розмір, щоб додати товар у кошик');
    msg.style.fontSize = '15px';
    sizes.appendChild(msg);

    document.addEventListener('click', function (ev) {
      var t = ev.target && ev.target.closest ? ev.target : null;
      if (!t) return;
      var v = t.closest('.js_variaty_good_input');
      if (v) {
        var id = v.getAttribute('data-good_id');
        if (id) {
          mainInputs().forEach(function (i) { if (i.value === currentId) i.value = id; });
          currentId = id; chosen = true; msg.style.display = 'none';
        }
        return;
      }
      if (t.closest('.js_buy-good') && !chosen) {
        ev.preventDefault(); ev.stopImmediatePropagation();
        msg.style.display = 'block';
        sizes.scrollIntoView({ behavior: 'smooth', block: 'center' });
        var sel = sizes.querySelector('.global__select-input');
        if (sel) setTimeout(function () { sel.click(); }, 300);
      }
    }, true);
  }

  /* ---------- DoctorDeco: оплата частинами в кошику ---------- */
  function initDecoMono() {
    var form = document.getElementById('order_form');
    if (!form || !monoOn() || document.getElementById('mono_parts')) return;
    var radios = form.querySelectorAll('input[name="payment"]');
    if (!radios.length) return;
    css();
    var lastWrap = radios[radios.length - 1].closest('.form-radio-wrap');
    var wrap = el('div', 'form-radio-wrap');
    wrap.innerHTML = '<input class="form-radio-input input-hidden radio_butt payment_radio" name="payment" type="radio" ' +
      'data-payment="mono" id="mono_parts" value="2"><label for="mono_parts" class="radio-label"><span class="radio-border"></span>' +
      '<span class="form-radio-name">Покупка частинами monobank (3–6 платежів)</span></label>';
    lastWrap.after(wrap);
    var radio = wrap.querySelector('input');
    var totEl = document.querySelector('.cart-edit-all-sum-price');
    var box = makeMonoBox(function () { return parseSum(totEl && totEl.textContent); });
    box.box.style.marginLeft = '0';
    wrap.after(box.box);
    function show() { box.box.style.display = radio.checked ? 'block' : 'none'; box.refresh(); }
    form.addEventListener('change', function (ev) { if (ev.target.name === 'payment') show(); });
    show();
    var done = false;
    document.addEventListener('click', function (ev) {
      if (!(ev.target.closest && ev.target.closest('#do_order_btn'))) return;
      if (!radio.checked || done) return;
      var $ = window.jQuery;
      if ($ && $.fn.valid && !$(form).valid()) return; /* сайт сам покаже помилки */
      ev.preventDefault(); ev.stopImmediatePropagation();
      if (form.__npwBusy) return;
      var ph = (form.querySelector('input[name="phone"]') || {}).value || '';
      form.__npwBusy = true;
      box.status('Створюємо заявку в monobank…');
      monoCreate(ph, parseSum(totEl && totEl.textContent), [box.parts()]).then(function (r) {
        form.__npwBusy = false;
        if (!r || !r.ok) { box.status(monoErrText(r), true); return; }
        form.__npwBusy = true;
        box.status('Надсилаємо запит у застосунок monobank…');
        monoWait(r.order_id).then(function (w) {
        form.__npwBusy = false;
        if (w.fail) { box.status(monoErrText(w), true); return; }
        done = true;
        var c = document.getElementById('order_comment');
        var note = 'Покупка частинами monobank: ' + box.parts() + ' платежів по ' + box.perMonth() + ' грн; заявка mono ' + r.store_order_id;
        if (c) c.value = note + (c.value.trim() ? '\n' + c.value : '');
        box.status('✓ Заявку надіслано. Підтвердіть покупку в застосунку monobank.');
        document.getElementById('do_order_btn').click();
        });
      }).catch(function () { form.__npwBusy = false; box.status(monoErrText(null), true); });
    }, true);
  }

  /* ---------- «6 × X ₴» біля ціни на картці товару ---------- */
  function initPriceBadges() {
    if (!monoOn() || window.__npwBadges) return;
    window.__npwBadges = true;
    css();
    function badge(host, price, son) {
      if (!host || price < MONO_MIN || (host.nextElementSibling && host.nextElementSibling.classList.contains('npw-mono-badge'))) return;
      var d = el('div', 'npw-mono-badge' + (son ? ' son' : ''));
      d.innerHTML = '<div class="npw-mb-top"><span class="npw-mb-paw">' + PAW + '</span>' +
        '<div><div class="npw-mc-sum"></div><div class="npw-mc-n"></div></div>' +
        '<div class="npw-mc-l">Покупка частинами<br>monobank</div></div><div class="npw-mb-row"></div>';
      d.querySelector('.npw-mb-paw svg').setAttribute('class', 'npw-mb-paw');
      var row = d.querySelector('.npw-mb-row');
      var chips = MONO_PARTS.map(function (k) {
        var c = el('button', 'npw-mb-c', plat(k)); c.type = 'button';
        c.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); monoSave(k); draw(); });
        row.appendChild(c); return { k: k, c: c };
      });
      function draw() {
        var n = monoSaved();
        d.querySelector('.npw-mc-sum').textContent = fmtUAH(price / n) + ' ₴';
        d.querySelector('.npw-mc-n').textContent = '× ' + plat(n);
        chips.forEach(function (x) { x.c.classList.toggle('on', x.k === n); });
      }
      draw();
      host.after(d);
    }
    document.querySelectorAll('.good-page-title-price .good-page-new-price, .good-page-title-price .good-page-price').forEach(function (h) {     /* DoctorDeco */
      if (h.closest('.mobile-price-fixed')) return;  // нижня закріплена панель на телефоні: там блок стискає назву й ціну
      var a = h.querySelector('.action-price') || h.querySelector('.price');
      badge(h, parseSum(a && a.textContent));
    });
    var sp = document.querySelector('.good-page__price');                          /* doctorson */
    if (sp) {
      var anchorEl = sp.parentElement.querySelector('.good-page__stock') || sp;
      var upd = function () {
        var old = anchorEl.nextElementSibling;
        if (old && old.classList.contains('npw-mono-badge')) old.remove();
        var act = sp.querySelector('.action');
        badge(anchorEl, parseSum((act || sp).textContent), true);
      };
      upd();
      document.addEventListener('click', function (ev) {
        if (ev.target.closest && ev.target.closest('.js_variaty_good_input')) setTimeout(upd, 50);
      });
    }
  }


  /* ---------- doctorson: однаковий вигляд карток у каталозі ---------- */

  /* ---------- doctorson: розмітка schema.org Product на сторінці товару ----------
   * Сайт не віддає структуровані дані — без них Google не показує ціну/наявність у пошуку
   * і Merchant Center не може звірити ціну. Будуємо JSON-LD з того, що видно на сторінці. */
  function initSonSchema() {
    if (!/doctorson\.com\.ua$/.test(location.hostname) || document.getElementById('npw-ld')) return;
    var h1 = document.querySelector('h1.good-page__title'), pr = document.querySelector('.good-page__price');
    if (!h1 || !pr) return;
    var num = function (t) { return +(String(t || '').replace(/[^\d]/g, '')) || 0; };
    var old = pr.querySelector('.old'), oldV = old ? num(old.textContent) : 0;
    var vals = [];
    [].forEach.call(pr.children, function (c) { if (c !== old && !c.classList.contains('old')) { var v = num(c.textContent); if (v > 0) vals.push(v); } });
    if (!vals.length) return;
    var stock = ((document.querySelector('.good-page__stock') || {}).textContent || '').toLowerCase();
    var avail = /немає|відсутн|нет в наличии/.test(stock) ? 'OutOfStock' : /замовл|заказ/.test(stock) ? 'BackOrder' : 'InStock';
    var meta = function (sel) { var m = document.querySelector(sel); return m ? m.getAttribute('content') : ''; };
    var img = (meta('meta[property="og:image"]') || '').replace('/storage/market/small/', '/storage/market/big/');
    var idEl = document.querySelector('.good-page input[name="good_id"], input[name="good_id"]');
    var brand = ((document.querySelector('.good-brand__title') || {}).textContent || '').trim();
    var url = location.origin + location.pathname;
    var valid = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    var offer = vals.length > 1 && Math.min.apply(null, vals) !== Math.max.apply(null, vals)
      ? { '@type': 'AggregateOffer', priceCurrency: 'UAH', lowPrice: Math.min.apply(null, vals), highPrice: Math.max.apply(null, vals), offerCount: vals.length, availability: 'https://schema.org/' + avail, url: url }
      : { '@type': 'Offer', priceCurrency: 'UAH', price: vals[0], availability: 'https://schema.org/' + avail, url: url, priceValidUntil: valid, itemCondition: 'https://schema.org/NewCondition',
          seller: { '@type': 'Organization', name: 'Doctor Son' },
          shippingDetails: { '@type': 'OfferShippingDetails', shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: 'UAH' }, shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'UA' } } };
    if (oldV > vals[0] && offer['@type'] === 'Offer') offer.priceSpecification = { '@type': 'UnitPriceSpecification', priceType: 'https://schema.org/StrikethroughPrice', price: oldV, priceCurrency: 'UAH' };
    var ld = { '@context': 'https://schema.org', '@type': 'Product', name: h1.textContent.trim(), url: url, offers: offer };
    if (img) ld.image = [img];
    if (brand) ld.brand = { '@type': 'Brand', name: brand };
    if (idEl && +idEl.value > 1) { ld.sku = String(idEl.value); ld.mpn = String(idEl.value); }
    var d = meta('meta[name="description"]'); if (d) ld.description = d.trim().slice(0, 500);
    var sc = document.createElement('script'); sc.type = 'application/ld+json'; sc.id = 'npw-ld';
    sc.textContent = JSON.stringify(ld);
    document.head.appendChild(sc);
  }


  /* ---------- DoctorDeco: розмітка schema.org Product (тема її не віддає; наявність — з docs/np/stock.json) ---------- */
  function initDecoSchema() {
    if (!/doctordeco\.com\.ua$/.test(location.hostname) || document.getElementById('npw-ld')) return;
    var h1 = document.querySelector('h1.good-page-title'), pr = document.querySelector('.good-page-price');
    var idEl = document.querySelector('input[name="good_id"]');
    if (!h1 || !pr || !idEl) return;
    var nums = (pr.textContent.match(/\d[\d\s]*\s*₴/g) || []).map(function (t) { return +t.replace(/[^\d]/g, ''); }).filter(Boolean);
    if (!nums.length) return;
    var price = Math.min.apply(null, nums), oldV = Math.max.apply(null, nums);
    var meta = function (sel) { var m = document.querySelector(sel); return m ? m.getAttribute('content') : ''; };
    var img = (meta('meta[property="og:image"]') || '').replace('/storage/market/small/', '/storage/market/big/');
    var brand = ((document.querySelector('.brand-block .brand-name') || {}).textContent || '').trim();
    var url = location.origin + location.pathname, id = String(idEl.value);
    fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/stock.json?h=' + Math.floor(Date.now() / 3600000)).then(function (r) { return r.json(); }).catch(function () { return {}; }).then(function (j) {
      if (document.getElementById('npw-ld')) return;
      var avail = (j.d || {})[id] ? 'InStock' : 'BackOrder';
      var offer = { '@type': 'Offer', priceCurrency: 'UAH', price: price, availability: 'https://schema.org/' + avail, url: url,
        priceValidUntil: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), itemCondition: 'https://schema.org/NewCondition',
        seller: { '@type': 'Organization', name: 'DoctorDeco' },
        shippingDetails: { '@type': 'OfferShippingDetails', shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: 'UAH' }, shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'UA' } } };
      if (oldV > price) offer.priceSpecification = { '@type': 'UnitPriceSpecification', priceType: 'https://schema.org/StrikethroughPrice', price: oldV, priceCurrency: 'UAH' };
      var ld = { '@context': 'https://schema.org', '@type': 'Product', name: h1.textContent.replace(/\s+/g, ' ').trim(), url: url, sku: id, offers: offer };
      if (img) ld.image = [img];
      if (brand) ld.brand = { '@type': 'Brand', name: brand };
      var d = meta('meta[name="description"]'); if (d && d.trim()) ld.description = d.trim().slice(0, 500);
      var sc = document.createElement('script'); sc.type = 'application/ld+json'; sc.id = 'npw-ld';
      sc.textContent = JSON.stringify(ld); document.head.appendChild(sc);
    });
  }

  /* На телефоні велика кнопка «Написати в Telegram» закриває товар — лишаємо тільки круглу іконку */
  function initTgCompact() {
    if (document.getElementById('npw-tgc')) return;
    var st = el('style'); st.id = 'npw-tgc';
    st.textContent = '@media(max-width:575px){#ds-telegram-button{padding:4px!important;opacity:.92;gap:0!important;min-height:0!important}' +
      '#ds-telegram-button>:not(.ds-tg-icon){display:none!important}#ds-telegram-button .ds-tg-icon{width:38px!important;height:38px!important;flex-basis:38px!important}' +
      '#dd-telegram-button{padding:4px!important;opacity:.92;gap:0!important;min-height:0!important}#dd-telegram-button>:not(.dd-tg-icon){display:none!important}#dd-telegram-button .dd-tg-icon{width:38px!important;height:38px!important;flex-basis:38px!important}' +
      '.npwc-b{bottom:64px!important;right:12px!important;width:46px!important;height:46px!important;font-size:20px!important;line-height:44px!important;opacity:.92}.npwc-p{bottom:120px!important}' +
      /* DoctorDeco: на картці товару внизу закріплена смуга «ціна + Купити» — кнопки чату не повинні її закривати */
      'body:has(.mobile-price-fixed.active) #dd-telegram-button{bottom:136px!important}body:has(.mobile-price-fixed.active) .npwc-b{bottom:186px!important}body:has(.mobile-price-fixed.active) .npwc-p{bottom:242px!important}}';
    // DoctorDeco «Про нас»: у теми не задано шрифт для тексту — браузер брав стандартний (Times/Arial)
    st.textContent += '.about-us-text,.about-us-text *,.choice-of-beds-text,.choice-of-beds-text *,.main-slider-text,.main-slider-text *{font-family:robotoregular,Roboto,sans-serif!important}.choice-of-beds-text{line-height:1.6}.choice-of-beds-text p{margin:0 0 12px}' +
      '.about-us-text{line-height:1.65}.about-us-text p{margin:0 0 14px}.about-us-text b,.about-us-text strong{font-family:roboto_mediumregular,Roboto,sans-serif!important}';
    document.head.appendChild(st);
  }

  function initSonCards() {
    if (!/doctorson\.com\.ua$/.test(location.hostname)) return;
    // Вікно «Товар доданий в кошик» показує порожню назву — підставляємо заголовок сторінки
    var h1 = document.querySelector('h1');
    if (h1) new MutationObserver(function () {
      [].forEach.call(document.querySelectorAll('.modal__goods-title'), function (t) {
        if (!t.textContent.trim() && !t.closest('.order__info')) t.textContent = h1.textContent.trim();
      });
    }).observe(document.body, { childList: true, subtree: true });
    if (!document.getElementById('npw-cards')) {
      var st = el('style'); st.id = 'npw-cards';
      st.textContent =
        '.good{display:flex !important;flex-direction:column;height:100%;box-sizing:border-box}' +
        '.good .good__img{display:block;aspect-ratio:4/3;background:#fff;overflow:hidden}' +
        '.good .good__img picture,.good .good__img img{display:block;width:100% !important;height:100% !important;object-fit:contain}' +
        '.good .good__info{display:flex;flex-direction:column;flex:1 1 auto}' +
        '.good .good__title{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.6em;line-height:1.3}' +
        '.good .good__desk{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;height:4.2em;line-height:1.4;margin-bottom:10px}' +
        '.good .good__price{margin-top:auto;white-space:nowrap;min-height:1.6em}' +
        '.good .good__btn{margin-top:14px}';
      document.head.appendChild(st);
    }
    var DESC = null, waiting = [];
    function fill(box, t) {
      try { var path = new URL(t.href).pathname; if (DESC && DESC[path]) { box.textContent = DESC[path]; box.removeAttribute('data-npw-clean'); clean(box); } } catch (e) {}
      if (!box.textContent.trim()) spec(box);
    }
    // шаблонні фрази, що повторюються в десятках карток, — прибираємо, лишаємо конкретику про товар
    var GENERIC = /^(Це модель для тих|Підійде тим, хто шукає баланс|У Матрац |Це варіант для основного ліжка|Ця модель має сенс|Подушку варто обирати|Тут варто платити|Тут головне|Тут важливо не просто|Головне питання тут|У цієї моделі є конкретна логіка|Якщо порівнюєте|Цей матрац має сенс|Хороший вибір для тих|Цю модель варто розглядати|Також: під час вибору|Орієнтуйтеся на форму)/;
    function clean(box) {
      if (box.getAttribute('data-npw-clean')) return;
      box.setAttribute('data-npw-clean', '1');
      var parts = box.textContent.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+/);
      var keep = parts.filter(function (x) { return !GENERIC.test(x); });
      if (keep.length && keep.length < parts.length) box.textContent = keep.join(' ');
    }
    // факти моделі (жорсткість · висота · гарантія) замість загальних фраз; працює і для копій слайдів
    function spec(box) {
      if (box.getAttribute('data-npw-spec')) return;
      npwSpecs().then(function (sp) {
        if (box.getAttribute('data-npw-spec')) return;
        box.setAttribute('data-npw-spec', '1');
        var g = box.closest('.good');
        if (g && g.getAttribute('data-npw-pop')) return;
        var a = g && g.querySelector('a.good__title, a.good__img');
        var path = a ? a.pathname.replace(/^\/(uk|ru)\//, '/').replace(/\/$/, '') : '';
        var f = sp.specs && sp.specs[path];
        if (f) { box.textContent = f; return; }

        var parts = box.textContent.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+/);
        var keep = parts.filter(function (x) { return x && !GENERIC.test(x); });
        if (keep.length < parts.length) box.textContent = keep.join(' ');
        if (!box.textContent.trim()) {
          var tl = ((g && g.querySelector('.good__title')) || {}).textContent || '', w = null, k;
          for (k in (sp.warranty || {})) if (tl.toLowerCase().indexOf(k) !== -1) w = sp.warranty[k];
          var ty = /безпружин/i.test(tl) ? 'Безпружинний матрац' : (/пружин/i.test(tl) ? 'Пружинний матрац' : '');
          box.textContent = [ty, w ? 'гарантія ' + (w === 1 ? '1 рік' : (w < 5 ? w + ' роки' : w + ' років')) : '', 'оплата частинами до 6 платежів']
            .filter(Boolean).join(' · ').replace(/^./, function (c) { return c.toUpperCase(); });
        }
      });
    }
    function fix(root) {
      (root.querySelectorAll ? root : document).querySelectorAll('.good .good__info').forEach(function (inf) {
        var ex = inf.querySelector('.good__desk');
        if (ex) { clean(ex); spec(ex); return; }
        var t = inf.querySelector('.good__title');
        if (!t) return;
        var box = el('div', 'good__desk'); t.after(box);
        if (DESC) fill(box, t); else waiting.push([box, t]);
      });
    }
    fetch(NPW_BASE + 'son-desc.json?d=' + new Date().toISOString().slice(0, 13)).then(function (r) { return r.json(); })
      .then(function (j) { DESC = j || {}; waiting.forEach(function (x) { fill(x[0], x[1]); }); waiting = []; })
      .catch(function () { DESC = {}; });
    fix(document);
    new MutationObserver(function (m) { m.forEach(function (r) { r.addedNodes.forEach(function (n) { if (n.nodeType === 1) fix(n); }); }); })
      .observe(document.body, { childList: true, subtree: true });
  }



  /* ---------- doctorson: дрібні правки сторінок (зірки, розмір, порядок блоків, 0 грн) ---------- */
  function initSonPolish() {
    if (!/doctorson\.com\.ua$/.test(location.hostname)) return;
    // швидкість (CLS): на екранах < 1536px тема після завантаження переносить верхню смужку в мобільне меню,
    // і вся сторінка стрибає. Ховаємо смужку одразу, поки вона ще в шапці (у меню вона показується як і раніше).
    if (!document.getElementById('npw-cls')) {
      var cs = el('style'); cs.id = 'npw-cls';
      cs.textContent = '@media (max-width:1535px){.js_header>.js_header-top{display:none !important}}';
      document.head.appendChild(cs);
    }
    if (!document.getElementById('npw-polish')) {
      var st = el('style'); st.id = 'npw-polish';
      st.textContent =
        '.good .good__rating{display:none !important}' +
        '#company_reviews .global__title{font-size:clamp(22px,2.6vw,32px) !important;line-height:1.2}' +
        '#company_reviews .form__name{font-size:15px !important;margin-bottom:6px}' +
        '#company_reviews .form__input,#company_reviews textarea{font-size:15px !important}' +
        '#company_reviews .form__agree,#company_reviews label{font-size:14px}';
      document.head.appendChild(st);
    }
    // зірки в картках були лише в частини товарів і вели на форму «Залишити відгук» — ховаємо (Ігор, 25.12.2026)
    // «Оберіть розмір» замість назви моделі в списку розмірів
    var si = document.querySelector('.good-page__sizes .js_good_variants_select');
    if (si && !/\d/.test(si.textContent)) si.textContent = 'Оберіть розмір';
    // на сторінці товару: спочатку популярні / інші товари, потім форма відгуку
    var rev = document.getElementById('company_reviews');
    var pops = document.querySelectorAll('section.js_popular__wrapper');
    if (rev && pops.length) {
      var last = pops[pops.length - 1];
      if (rev.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING) last.after(rev);
    }
    // товари без ціни (0 грн) не показуємо в каталозі та добірках
    function hideZero(root) {
      (root.querySelectorAll ? root : document).querySelectorAll('.good .good__price').forEach(function (p) {
        if (/^\s*(від\s*)?0\s*грн/i.test(p.textContent.replace(/\s+/g, ' '))) {
          var g = p.closest('.good'), box = g.closest('.swiper-slide') || (g.parentElement && g.parentElement.children.length === 1 ? g.parentElement : g);
          box.style.setProperty('display', 'none', 'important');
        }
      });
    }
    hideZero(document);
    new MutationObserver(function (m) { m.forEach(function (r) { r.addedNodes.forEach(function (n) { if (n.nodeType === 1) hideZero(n); }); }); })
      .observe(document.body, { childList: true, subtree: true });
  }

  /* ---------- Сповіщення про кожне замовлення в Telegram ----------
   * При натисканні «Оформити» запамʼятовуємо дані замовлення, а на сторінці «Дякуємо»
   * надсилаємо їх посереднику (він пише в Telegram). Так приходять лише замовлення, що пройшли. */
  var ORDER_KEY = 'npw_pending_order';
  function txt(n) { return n ? n.textContent.replace(/\s+/g, ' ').trim() : ''; }
  function val(form, sel) { var i = form.querySelector(sel); return i ? String(i.value || '').trim() : ''; }
  function radioText(form, name) {
    var r = form.querySelector('input[name="' + name + '"]:checked');
    if (!r) return '';
    var l = r.closest('label') || (r.id && document.querySelector('label[for="' + r.id + '"]'));
    return txt(l || r.parentElement);
  }
  /* Комплект −7% (doctorson): зберігається при «Купити комплект»; дійсний 3 дні й лише поки всі товари в кошику */
  var BUNDLE_KEY = 'npw_bundle';
  function npwBundle() {
    var b = null;
    try { b = JSON.parse(localStorage.getItem(BUNDLE_KEY) || 'null'); } catch (e) {}
    if (!b || Date.now() - (b.at || 0) > 3 * 864e5) return null;
    var rows = document.querySelectorAll('.order__info .modal__goods-values');
    if (!rows.length) return b;
    var norm = function (t) { return String(t || '').toLowerCase().replace(/[^a-zа-яіїєґ0-9]+/gi, ''); };
    var have = [].map.call(rows, function (g) { return norm(txt(g.querySelector('.modal__goods-title'))); });
    var ok = b.names.every(function (n) { var k = norm(n); return have.some(function (h) { return h && (h.indexOf(k) >= 0 || k.indexOf(h) >= 0); }); });
    return ok ? b : null;
  }
  /* Подарунок за покупку на сайті (doctorson): матрац FDM від 15 000 ₴ → наматрацник-протектор FDM 3D у подарунок */
  var GIFT_MIN = 15000, GIFT = null, giftCbs = [];
  function loadGift(cb) {
    if (GIFT) return cb && cb();
    if (cb) giftCbs.push(cb);
    if (giftCbs.loading) return; giftCbs.loading = true;
    fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/gift_fdm.json?h=' + Math.floor(Date.now() / 3600000))
      .then(function (r) { return r.json(); }).then(function (d) { GIFT = d; giftCbs.forEach(function (f) { f(); }); }).catch(function () {});
  }
  function npwGift() {
    if (!GIFT || npwBundle()) return null;
    var rows = document.querySelectorAll('.order__info .modal__goods-values');
    for (var i = 0; i < rows.length; i++) {
      var img = rows[i].querySelector('img'), f = img ? (img.getAttribute('src') || '').split('/').pop() : '';
      if (GIFT.imgs.indexOf(f) < 0) continue;
      var pr = rows[i].querySelector('.modal__goods-price');
      if (Math.round(parseSum(pr ? pr.textContent : '')) < GIFT_MIN) continue;
      return { name: txt(rows[i].querySelector('.modal__goods-title')).trim() };
    }
    return null;
  }
  function initSonGift() {
    if (!/doctorson\.com\.ua$/.test(location.hostname)) return;
    var h1 = document.querySelector('.good-page__title'), btns = document.querySelector('.good-page__buttons'), priceBox = document.querySelector('.good-page__price');
    if (!h1 || !btns || !priceBox) return;
    var main = [].filter.call(document.querySelectorAll('input[name="good_id"]'), function (x) { return !x.closest('.good, .npw-recs, .npw-rv'); })[0];
    if (!main) return;
    loadGift(function () { if (GIFT.ids.indexOf(String(main.value)) >= 0) showGift(); });
    function showGift() {
    var box = document.createElement('div'); box.className = 'npw-gift';
    box.style.cssText = 'margin:12px 0;padding:11px 13px;border-radius:10px;border:1px solid #C5B584;background:#1b1b1b;color:#eee;font-size:14px;line-height:1.4;max-width:440px';
    box.innerHTML = '🎁 <b style="color:#C5B584">Купуйте на сайті — наматрацник у подарунок.</b><br>Замовляєте цей матрац тут, на doctorson.com.ua, — наматрацник-протектор FDM Protector 3D вашого розміру кладемо в ту саму коробку безкоштовно.';
    btns.after(box);
    function upd() {
      var a = priceBox.querySelector('.action'); var p = Math.round(parseSum((a || priceBox).textContent));
      box.style.display = p >= GIFT_MIN ? '' : 'none';
    }
    upd();
    document.addEventListener('click', function (ev) { if (ev.target.closest && ev.target.closest('.js_variaty_good_input')) { setTimeout(upd, 100); setTimeout(upd, 700); } });
    }
  }
  /* ID товару в кошику (для ShopEx360): data-атрибут рядка або посилання на товар */
  function goodId(g) {
    var a = g.getAttribute('data-good_id') || g.getAttribute('data-good-id') || g.getAttribute('data-id') || '';
    if (!a) { var e = g.querySelector('[data-good_id],[data-good-id],[data-id]'); if (e) a = e.getAttribute('data-good_id') || e.getAttribute('data-good-id') || e.getAttribute('data-id') || ''; }
    return String(a).replace(/\D/g, '');
  }
  function collectSon() {
    var form = document.querySelector('form.js_form[data-form="order"]');
    if (!form) return null;
    var items = [].map.call(document.querySelectorAll('.order__info .modal__goods-values'), function (g) {
      return { id: goodId(g), name: txt(g.querySelector('.modal__goods-title')), count: txt(g.querySelector('.modal__goods-num')).replace(/\D/g, '') || '1',
        sum: txt(g.querySelector('.modal__goods-prices')) };
    });
    return { site: 'son', name: val(form, 'input[name="name"]'), phone: val(form, 'input[name="phone"]'), email: val(form, 'input[name="email"]'),
      details: [val(form, 'input[name="content"]'), refLines()].filter(Boolean).join('\n'), items: items, total: txt(document.querySelector('.order__all-value')) };
  }
  function collectDeco() {
    var form = document.getElementById('order_form');
    if (!form) return null;
    var items = [].map.call(document.querySelectorAll('.cart-edit-item'), function (g) {
      return { id: goodId(g), name: txt(g.querySelector('.cart_tile__name')), count: txt(g.querySelector('.count-goods')) || '1', sum: txt(g.querySelector('.cart-edit-price')) };
    });
    var lines = [];
    var d = radioText(form, 'delivery'); if (d) lines.push('Доставка: ' + d + (val(form, 'input[name="city"]') ? ' — ' + val(form, 'input[name="city"]') : ''));
    var pm = radioText(form, 'payment'); if (pm) lines.push('Оплата: ' + pm);
    var c = val(form, '#order_comment'); if (c) lines.push('Коментар: ' + c);
    return { site: 'deco', name: [val(form, 'input[name="firstname"]'), val(form, 'input[name="lastname"]')].filter(Boolean).join(' '),
      phone: val(form, 'input[name="phone"]'), email: val(form, 'input[name="email"]'), details: lines.concat(refLines()).join('\n'), items: items,
      total: txt(document.querySelector('.cart-edit-all-sum-price')) };
  }
  function initOrderNotify() {
    if (!MONO_API) return;
    if (/order_confirmed|success-purchase/.test(location.pathname)) {
      var raw = null;
      try { raw = sessionStorage.getItem(ORDER_KEY); sessionStorage.removeItem(ORDER_KEY); } catch (e) {}
      if (!raw) return;
      var o; try { o = JSON.parse(raw); } catch (e) { return; }
      if (!o || Date.now() - (o.at || 0) > 30 * 60 * 1000) return;
      fetch(MONO_API + '/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o), keepalive: true }).catch(function () {});
      return;
    }
    var submitted = false, leavingOk = false;
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      if (t.closest('.order__info-link, a[href*="/catalog/cart"]')) leavingOk = true;   /* пішов редагувати кошик */
      var o = null;
      if (t.closest('#do_order_btn')) o = collectDeco();
      else if (t.closest('form.js_form[data-form="order"] .js_form__submit')) o = collectSon();
      if (!o) return;
      submitted = true;
      o.at = Date.now();
      try { sessionStorage.setItem(ORDER_KEY, JSON.stringify(o)); } catch (e) {}
    }, true);

    /* Незавершене замовлення: телефон введено, але «Оформити» не натиснули і пішли зі сторінки */
    var collect = document.getElementById('order_form') ? collectDeco : (document.querySelector('form.js_form[data-form="order"]') ? collectSon : null);
    if (!collect) return;
    var phoneEl = document.querySelector('#order_form input[name="phone"], form.js_form[data-form="order"] input[name="phone"]');
    if (phoneEl && !document.querySelector('.npw-phone-note')) {
      var note = el('div', 'npw-phone-note', 'Якщо не завершите оформлення, менеджер може зателефонувати, щоб допомогти із замовленням.');
      (phoneEl.closest('.form__item, .cart-input-wrap') || phoneEl).after(note);
    }
    function maybeAbandoned() {
      if (submitted || leavingOk) return;
      var o = collect();
      if (!o || String(o.phone).replace(/\D/g, '').length < 10 || !o.items.length) return;
      var sig = o.phone.replace(/\D/g, '') + '|' + o.total;
      try { if (sessionStorage.getItem('npw_abandoned') === sig) return; sessionStorage.setItem('npw_abandoned', sig); } catch (e) {}
      o.abandoned = true;
      var body = JSON.stringify(o);
      if (!(navigator.sendBeacon && navigator.sendBeacon(MONO_API + '/order', new Blob([body], { type: 'text/plain' })))) {
        fetch(MONO_API + '/order', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: body, keepalive: true }).catch(function () {});
      }
    }
    window.addEventListener('pagehide', maybeAbandoned);
    var idle;
    document.addEventListener('input', function () { clearTimeout(idle); idle = setTimeout(maybeAbandoned, 10 * 60 * 1000); }, true);
  }



  /* ---------- «Порадь другу»: кешбек 5% тому, хто порадив (обидва сайти) ---------- */
  // ?ref=КОД у посиланні запам'ятовуємо на 60 днів; код того, хто порадив, і власний код покупця
  // додаються до повідомлення про замовлення в Telegram. Кешбек нараховує менеджер вручну.
  var REF_BY = 'npw_ref_by', REF_MY = 'npw_ref_my';
  function refMy() {
    var c = null;
    try { c = localStorage.getItem(REF_MY); } catch (e) {}
    if (!c || !/^[A-Z0-9]{6}$/.test(c)) {
      var A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; c = '';
      for (var i = 0; i < 6; i++) c += A.charAt(Math.floor(Math.random() * A.length));
      try { localStorage.setItem(REF_MY, c); } catch (e) {}
    }
    return c;
  }
  function refBy() {
    try {
      var r = JSON.parse(localStorage.getItem(REF_BY) || 'null');
      if (r && r.c && Date.now() - r.at < 60 * 864e5 && r.c !== localStorage.getItem(REF_MY)) return r.c;
    } catch (e) {}
    return '';
  }
  function refLines() {
    var by = refBy(), l = [];
    if (by) l.push('🤝 Порадив клієнт з кодом ' + by + ' — нарахувати йому кешбек 5%');
    l.push('Код клієнта для «Порадь другу»: ' + refMy());
    return l.join('\n');
  }
  function initReferral() {
    var m = location.search.match(/[?&]ref=([A-Za-z0-9]{6})\b/);
    if (m) {
      var c = m[1].toUpperCase(), mine = null;
      try { mine = localStorage.getItem(REF_MY); } catch (e) {}
      if (c !== mine) try { localStorage.setItem(REF_BY, JSON.stringify({ c: c, at: Date.now() })); } catch (e) {}
    }
    if (!/order_confirmed|success-purchase/.test(location.pathname) || document.querySelector('.npw-ref')) return;
    var son = /doctorson/.test(location.hostname);
    var link = location.origin + '/uk?ref=' + refMy();
    var st = el('style');
    st.textContent = '.npw-ref{max-width:620px;margin:28px auto;padding:22px 24px;border-radius:14px;text-align:left;font-size:16px;line-height:1.45;' +
      (son ? 'background:#151515;border:1px solid #C5B584;color:#eee' : 'background:#f6f2ea;border:1px solid #d8c9a3;color:#222') + '}' +
      '.npw-ref h3{margin:0 0 8px;font-size:20px;color:' + (son ? '#C5B584' : '#1d1d1b') + '}' +
      '.npw-ref p{margin:0 0 14px}.npw-ref-row{display:flex;gap:8px;flex-wrap:wrap}' +
      '.npw-ref input{flex:1 1 240px;min-width:0;padding:11px 12px;border-radius:8px;border:1px solid #C5B584;font:inherit;font-size:15px;' + (son ? 'background:#0b0b0b;color:#fff' : 'background:#fff;color:#222') + '}' +
      '.npw-ref button{padding:11px 18px;border:0;border-radius:8px;background:#C5B584;color:#111;font:inherit;font-weight:700;cursor:pointer}' +
      '.npw-ref small{display:block;margin-top:10px;opacity:.75;font-size:13px}';
    document.head.appendChild(st);
    var box = el('div', 'npw-ref');
    box.innerHTML = '<h3>Порадьте нас другу — отримайте кешбек 5%</h3>' +
      '<p>Надішліть другу своє посилання. Коли він оформить замовлення, ви отримаєте <b>кешбек 5% від суми його покупки</b> на ваше наступне замовлення.</p>' +
      '<div class="npw-ref-row"><input readonly value="' + link + '"><button type="button">' + (navigator.share ? 'Поділитися' : 'Скопіювати') + '</button></div>' +
      '<small>Ваш код: ' + refMy() + '. Назвіть його менеджеру під час наступного замовлення.</small>';
    var inp = box.querySelector('input'), btn = box.querySelector('button');
    btn.addEventListener('click', function () {
      if (navigator.share) { navigator.share({ title: son ? 'Doctor Son' : 'Doctor Deco', text: son ? 'Тут я купив матрац, раджу:' : 'Раджу цей магазин:', url: link }).catch(function () {}); return; }
      inp.select();
      (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).catch(function () { document.execCommand('copy'); });
      btn.textContent = 'Скопійовано ✓';
    });
    var anchor = document.querySelector('.result, .success-content, .main-wrap .container');
    if (anchor) anchor.after(box); else { var f = document.querySelector('footer'); if (f) f.before(box); else document.body.appendChild(box); }
  }


  /* ---------- doctorson, сторінка подяки: «Турбота після покупки» — підписка в Telegram-боті ---------- */
  function initCare() {
    if (!/doctorson\.com\.ua$/.test(location.hostname) || !MONO_API) return;
    if (!/order_confirmed|success-purchase/.test(location.pathname) || document.querySelector('.npw-care')) return;
    fetch(MONO_API + '/bot').then(function (r) { return r.json(); }).then(function (b) {
      if (!b || !b.username || document.querySelector('.npw-care')) return;
      var st = el('style');
      st.textContent = '.npw-care{max-width:620px;margin:28px auto 0;padding:22px 24px;border-radius:14px;background:#151515;border:1px solid #C5B584;color:#eee;font-size:16px;line-height:1.45;text-align:left}' +
        '.npw-care h3{margin:0 0 8px;font-size:20px;color:#C5B584}.npw-care ul{margin:0 0 16px;padding-left:20px;list-style:disc}.npw-care li{margin:3px 0;list-style:disc}' +
        '.npw-care a.npw-care-go{display:inline-flex;align-items:center;gap:8px;padding:12px 20px;border-radius:8px;background:#229ED9;color:#fff;font-weight:700;text-decoration:none}';
      document.head.appendChild(st);
      var box = el('div', 'npw-care');
      box.innerHTML = '<h3>Турбота про ваш сон — у Telegram</h3>' +
        '<ul><li>поради на перші дні з новим матрацом;</li><li>нагадаємо, коли розвернути матрац, щоб служив довше;</li>' +
        '<li>швидкий зв\'язок з менеджером, якщо щось не так.</li></ul>' +
        '<a class="npw-care-go" target="_blank" rel="noopener">✈ Підключити в Telegram</a>';
      box.querySelector('a').href = 'https://t.me/' + b.username + '?start=care_' + refMy();
      var anchor = document.querySelector('.result, .success-content, .main-wrap .container');
      if (anchor) anchor.after(box); else { var f = document.querySelector('footer'); if (f) f.before(box); }
    }).catch(function () {});
  }

  /* ---------- doctorson: кнопка «Поділитися / скопіювати посилання» на сторінці товару ---------- */
  // Потрібна тим, у кого сайт відкрито як застосунок (без адресного рядка).
  function initSonShare() {
    if (!/doctorson\.com\.ua$/.test(location.hostname)) return;
    var h1 = document.querySelector('h1.good-page__title');
    if (!h1 || document.querySelector('.npw-share')) return;
    var st = el('style');
    st.textContent = '.npw-share{display:inline-flex;align-items:center;gap:8px;margin:10px 0 4px;padding:8px 14px;' +
      'border:1px solid #C5B584;border-radius:22px;background:transparent;color:#C5B584;font:inherit;font-size:15px;cursor:pointer}' +
      '@media (hover:hover){.npw-share:hover{background:#C5B584;color:#111}}.npw-share svg{width:18px;height:18px;fill:currentColor}';
    document.head.appendChild(st);
    var b = el('button', 'npw-share');
    b.type = 'button';
    b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M18 16a3 3 0 0 0-2.4 1.2l-6.7-3.4a3 3 0 0 0 0-1.6l6.7-3.4A3 3 0 1 0 15 7l-6.7 3.4a3 3 0 1 0 0 3.2L15 17a3 3 0 1 0 3-1z"/></svg><span>Поділитися</span>';
    var label = b.querySelector('span');
    function done(t) { label.textContent = t; setTimeout(function () { label.textContent = 'Поділитися'; }, 2500); }
    function copy(url) {
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(url).then(function () { done('Посилання скопійовано'); }, function () { legacy(url); });
      } else legacy(url);
    }
    function legacy(url) {
      var t = el('textarea'); t.value = url; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); done('Посилання скопійовано'); } catch (e) { prompt('Скопіюйте посилання:', url); }
      t.remove();
    }
    b.addEventListener('click', function () {
      var url = location.href.split('#')[0];
      if (navigator.share) {
        navigator.share({ title: h1.textContent.trim(), url: url }).catch(function (e) { if (e && e.name !== 'AbortError') copy(url); });
      } else copy(url);
    });
    h1.after(b);
  }

  /* ---------- DoctorDeco: «Приміряти у себе» (пілот: світло, картини, дзеркала) ---------- */
  function initDecoTryon() {
    if (!/doctordeco\.com\.ua$/.test(location.hostname) || !MONO_API) return;
    var h1 = document.querySelector('h1.good-page-title');
    if (!h1 || document.querySelector('.npw-try')) return;
    var crumbs = Array.prototype.map.call(document.querySelectorAll('.breadcrumbs .crumb-li [itemprop="name"]'), function (x) { return x.textContent.trim(); });
    var top = crumbs[1] || '', sub = crumbs[2] || '', kind = null;
    if (top === 'Світло') kind = /Люстр|стельов/i.test(sub) ? 'hanging' : /Настільн/i.test(sub) ? 'table' : /Торшер/i.test(sub) ? 'floor' : /Бра/i.test(sub) ? 'wall' : null;
    else if (top === 'Картини') kind = 'wall';
    else if (top === 'Дзеркала') kind = /Підлог/i.test(sub) ? 'floor' : /Настільн/i.test(sub) ? 'table' : 'wall';
    if (!kind) return;
    var og = document.querySelector('meta[property="og:image"]');
    if (!og || !og.content) return;
    var productImg = og.content.replace('/storage/market/small/', '/storage/market/big/');
    // з галереї беремо фото товару на найсвітлішому однорідному фоні (без інтер'єру) — так ШІ переносить лише товар
    (function pickWhite() {
      var base = og.content.split('/').pop().replace(/-cover\.\w+$/, '');
      var seen = {}, cands = [];
      document.querySelectorAll('img[src*="/storage/market/"], source[srcset*="/storage/market/"]').forEach(function (n) {
        var u = n.getAttribute('src') || (n.getAttribute('srcset') || '').split(' ')[0];
        var m = /\/storage\/market\/\w+\/([^/?]+)\.(?:png|jpe?g|webp)/.exec(u || '');
        if (!m || m[1].indexOf(base) !== 0 || !/-(cover|\d+)$/.test(m[1]) || seen[m[1]]) return;
        seen[m[1]] = 1; cands.push(m[1]);
      });
      var best = -1;
      cands.slice(0, 8).forEach(function (stem) {
        var im = new Image();
        im.onload = function () {
          try {
            var c = document.createElement('canvas'), W = 48, H = 48; c.width = W; c.height = H;
            var x = c.getContext('2d'); x.drawImage(im, 0, 0, W, H);
            var d = x.getImageData(0, 0, W, H).data, n = 0, white = 0;
            for (var yy = 0; yy < H; yy++) for (var xx = 0; xx < W; xx++) {
              if (xx > 2 && xx < W - 3 && yy > 2 && yy < H - 3) continue;
              var i = (yy * W + xx) * 4; n++;
              if (d[i + 3] < 30 || (d[i] > 225 && d[i + 1] > 225 && d[i + 2] > 225)) white++;
            }
            var score = white / n;
            if (score > 0.85 && score > best) { best = score; productImg = im.src.replace(/\/storage\/market\/\w+\//, '/storage/market/big/'); }
          } catch (e) {}
        };
        im.src = '/storage/market/thumb/' + stem + '.png';
        im.onerror = function () { if (!/\.jpg$/.test(im.src)) im.src = '/storage/market/thumb/' + stem + '.jpg'; };
      });
    })();
    var name = h1.textContent.trim();

    var st = el('style');
    st.textContent =
      '.npw-try{display:inline-flex;align-items:center;gap:8px;margin:12px 0;padding:11px 18px;border:1px solid #111;border-radius:4px;background:#111;color:#fff;font:inherit;font-size:15px;cursor:pointer}' +
      '@media (hover:hover){.npw-try:hover{background:#fff;color:#111}}' +
      '.npw-tm{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:12px}' +
      '.npw-tb{background:#fff;color:#111;max-width:560px;width:100%;max-height:94vh;overflow:auto;border-radius:8px;padding:20px;position:relative;font-size:15px;line-height:1.45}' +
      '.npw-tb h3{margin:0 30px 8px 0;font-size:20px}.npw-tx{position:absolute;right:10px;top:6px;border:0;background:none;font-size:28px;cursor:pointer;color:#111}' +
      '.npw-tb img{max-width:100%;display:block;margin:10px auto;border-radius:6px}.npw-tb .npw-note{color:#666;font-size:13px}' +
      '.npw-tbtn{display:block;box-sizing:border-box;width:100%;margin-top:10px;padding:12px;border:0;border-radius:4px;background:#111;color:#fff;font:inherit;font-size:15px;cursor:pointer}' +
      '.npw-tbtn.sec{background:#eee;color:#111}.npw-tbtn:disabled{opacity:.5}.npw-terr{color:#d33;margin-top:8px}';
    document.head.appendChild(st);

    var btn = el('button', 'npw-try', '✨ Приміряти у себе');
    btn.type = 'button';
    // кнопку показуємо, лише коли Worker уже налаштований для примірки
    fetch(MONO_API + '/health').then(function (r) { return r.json(); }).then(function (h) {
      if (!h || !h.tryon) return;
      var buy = document.querySelector('.good-page-info > .good-page-btn-wrap');
      if (buy) buy.before(btn); else (h1.closest('.good-page-title-price') || h1).after(btn);
    }).catch(function () {});

    function resize(file) {
      return new Promise(function (res, rej) {
        var fr = new FileReader();
        fr.onload = function () {
          var im = new Image();
          im.onload = function () {
            var k = Math.min(1, 1280 / Math.max(im.width, im.height));
            var c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
            c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
            res(c.toDataURL('image/jpeg', 0.85));
          };
          im.onerror = rej; im.src = fr.result;
        };
        fr.onerror = rej; fr.readAsDataURL(file);
      });
    }

    btn.addEventListener('click', function () {
      var m = el('div', 'npw-tm'), b = el('div', 'npw-tb');
      var x = el('button', 'npw-tx', '×'); x.type = 'button';
      function close() { m.remove(); }
      x.onclick = close; m.addEventListener('click', function (e) { if (e.target === m) close(); });
      b.appendChild(x);
      b.appendChild(el('h3', '', 'Приміряти «' + name + '» у себе'));
      b.appendChild(el('div', '', 'Сфотографуйте кімнату або завантажте фото, і ми покажемо, як виглядатиме товар у вашому інтер\'єрі. Це займе 10–30 секунд.'));
      var input = el('input'); input.type = 'file'; input.accept = 'image/*'; input.style.display = 'none';
      var pick = el('button', 'npw-tbtn', '📷 Обрати фото кімнати'); pick.type = 'button';
      var prev = el('img'); prev.style.display = 'none';
      var go = el('button', 'npw-tbtn', 'Показати товар у моїй кімнаті'); go.type = 'button'; go.style.display = 'none';
      var err = el('div', 'npw-terr');
      var note = el('div', 'npw-note', 'Фото ніде не зберігається. Візуалізація створюється штучним інтелектом і є орієнтовною: розмір і деталі товару можуть відрізнятися.');
      [input, pick, prev, go, err, note].forEach(function (n) { b.appendChild(n); });
      m.appendChild(b); document.body.appendChild(m);
      var data = null;
      pick.onclick = function () { input.click(); };
      input.onchange = function () {
        var f = input.files && input.files[0]; if (!f) return;
        err.textContent = '';
        resize(f).then(function (d) { data = d; prev.src = d; prev.style.display = 'block'; go.style.display = 'block'; pick.textContent = '📷 Обрати інше фото'; pick.classList.add('sec'); })
          .catch(function () { err.textContent = 'Не вдалося прочитати фото. Спробуйте інше.'; });
      };
      go.onclick = function () {
        if (!data) return;
        go.disabled = true; pick.disabled = true; err.textContent = '';
        var steps = ['Аналізуємо кімнату…', 'Підбираємо місце для товару…', 'Узгоджуємо світло й тіні…', 'Майже готово…'], i = 0;
        go.textContent = steps[0];
        var t = setInterval(function () { i = Math.min(i + 1, steps.length - 1); go.textContent = steps[i]; }, 6000);
        fetch(MONO_API + '/tryon', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: data, product_image: productImg, name: name, kind: kind }) })
          .then(function (r) { return r.json(); })
          .then(function (r) {
            clearInterval(t); go.disabled = false; pick.disabled = false;
            if (r.ok) {
              prev.src = r.image; go.textContent = 'Спробувати ще раз';
              if (!b.querySelector('.npw-dl')) {
                var a = el('a', 'npw-tbtn sec npw-dl', 'Зберегти зображення'); a.download = 'doctordeco-primirka.png';
                a.style.textAlign = 'center'; a.style.textDecoration = 'none'; go.after(a);
              }
              b.querySelector('.npw-dl').href = r.image;
            } else {
              go.textContent = 'Показати товар у моїй кімнаті';
              err.textContent = r.error === 'limit' ? 'На сьогодні ліміт примірок вичерпано. Спробуйте завтра.'
                : r.error === 'limit_all' ? 'Сервіс тимчасово перевантажений. Спробуйте пізніше.'
                : 'Не вдалося створити візуалізацію. Спробуйте інше фото або пізніше.';
            }
          })
          .catch(function () { clearInterval(t); go.disabled = false; pick.disabled = false; go.textContent = 'Показати товар у моїй кімнаті'; err.textContent = 'Немає зв\'язку. Спробуйте ще раз.'; });
      };
    });
  }

  /* ---------- doctorson: власний чат-консультант (AI + менеджер у Telegram) замість Tawk ---------- */
  // Історія розмови — у sessionStorage браузера; на Worker іде лише поточна розмова. Tawk більше не вантажимо.
  function initLazyTawk() {
    if (!/(doctorson|doctordeco)\.com\.ua$/.test(location.hostname) || window.__npwChat || !MONO_API) return;
    window.__npwChat = true;
    // чат з'являється лише коли Worker уже вміє відповідати (/health → chat: true)
    fetch(MONO_API + '/health').then(function (r) { return r.json(); }).then(function (h) { if (h && h.chat) mountChat(); else loadTawkHidden(); }).catch(function () {});
  }
  function mountChat() {
    var DECO = /doctordeco/.test(location.hostname);
    var TXT = DECO ? { title: 'Консультант DoctorDeco', sub: 'Підберемо світло, меблі й декор', hello: 'Вітаю! Я консультант DoctorDeco. Допоможу підібрати світильники, меблі чи декор, підкажу наявність і ціни. Розрахунок освітлення й підбір — безкоштовно. Що шукаєте?', quick: ['Підібрати люстру', 'Розрахунок освітлення', 'Оплата частинами'] }
      : { title: 'Консультант Doctor Son', sub: 'Відповідаємо цілодобово · підберемо матрац', hello: 'Вітаю! Я консультант Doctor Son. Допоможу підібрати матрац, підкажу наявність, ціни й строки доставки. Що шукаєте?', quick: ['Підібрати матрац', 'Коли доставка?', 'Оплата частинами'] };
    var K = 'npwChat', st; var DECO_ = /doctordeco/.test(location.hostname);
    try { st = JSON.parse(sessionStorage.getItem(K) || 'null'); } catch (e) { st = null; }
    if (!st || !st.sid) st = { sid: (Date.now().toString(36) + Math.random().toString(36).slice(2, 12)).replace(/[^a-z0-9]/g, ''), m: [], after: 0, human: 0, open: false };
    function save() { try { sessionStorage.setItem(K, JSON.stringify(st)); } catch (e) {} }
    var css = el('style');
    css.textContent =
      '.npwc-b{position:fixed;right:20px;bottom:90px;bottom:calc(90px + env(safe-area-inset-bottom,0px));z-index:99990;width:60px;height:60px;border-radius:50%;border:0;background:#0A0A0A;color:#C5B584;border:1px solid #C5B584;box-shadow:0 4px 20px rgba(0,0,0,.22);cursor:pointer;font-size:26px;line-height:58px}' +
      '.npwc-b i{position:absolute;top:-2px;right:-2px;width:14px;height:14px;border-radius:50%;background:#2ecc71;border:2px solid #fff}' +
      '.npwc-p{position:fixed;right:20px;bottom:160px;z-index:99991;width:360px;max-width:calc(100vw - 24px);height:520px;max-height:calc(100vh - 180px);background:#fff;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.28);display:none;flex-direction:column;overflow:hidden;font:14px/1.45 inherit}' +
      '.npwc-p.on{display:flex}.npwc-h{background:#0A0A0A;color:#C5B584;padding:12px 14px;display:flex;align-items:center;gap:10px}.npwc-h b{display:block;font-size:15px}.npwc-h small{opacity:.8}' +
      '.npwc-x{margin-left:auto;background:none;border:0;color:#fff;font-size:22px;cursor:pointer}' +
      '.npwc-l{flex:1;overflow:auto;padding:12px;background:#f5f6f8;display:flex;flex-direction:column;gap:8px}' +
      '.npwc-m{opacity:1!important;max-width:85%;padding:8px 11px;border-radius:12px;white-space:pre-wrap;word-wrap:break-word}.npwc-m a{color:inherit;text-decoration:underline}' +
      '.npwc-m.u{align-self:flex-end;background:#0A0A0A;color:#fff;border-bottom-right-radius:4px}.npwc-m.a,.npwc-m.m{align-self:flex-start;background:#fff;color:#1a1a1a!important;border:1px solid #e3e6ea;border-bottom-left-radius:4px}' +
      '.npwc-pr{align-self:flex-start;display:flex;flex-direction:column;gap:6px;width:85%}' +
      '.npwc-pr a{display:flex;align-items:center;gap:10px;padding:9px 12px;background:#fff;border:1px solid #C5B584;border-radius:12px;color:#1a1a1a!important;text-decoration:none!important;line-height:1.3}' +
      '.npwc-pr a:hover{background:#faf7ef}.npwc-pr b{display:block;font-size:13px;font-weight:600}.npwc-pr small{display:block;font-size:13px;color:#555;margin-top:2px}' +
      '.npwc-pr em{margin-left:auto;flex:none;font-style:normal;background:#0A0A0A;color:#C5B584;border-radius:14px;padding:5px 10px;font-size:12px;white-space:nowrap}' +
      '.npwc-m.m{border-color:#2ecc71}.npwc-m.m:before{content:"Менеджер";display:block;font-size:11px;color:#27ae60;font-weight:600}.npwc-t{opacity:.6;font-style:italic}' +
      '.npwc-q{display:flex;flex-wrap:wrap;gap:6px;padding:0 12px 8px;background:#f5f6f8}.npwc-q button{border:1px solid #0A0A0A;color:#0A0A0A;background:#fff;border-radius:14px;padding:4px 10px;font-size:12px;cursor:pointer}' +
      '.npwc-f{display:flex;border-top:1px solid #e3e6ea}.npwc-f textarea{flex:1;border:0;color:#1a1a1a;background:#fff;padding:10px;resize:none;font:inherit;height:44px;outline:0}.npwc-f button{border:0;background:#0A0A0A;color:#fff;padding:0 16px;cursor:pointer;font-size:18px}' +
      '@media(max-width:575px){.npwc-b{right:12px;bottom:72px;width:52px;height:52px;line-height:50px;font-size:22px}.npwc-p{right:6px;left:6px;width:auto;bottom:132px;height:calc(100vh - 150px)}}';
    document.head.appendChild(css);
    var btn = el('button', 'npwc-b', '💬'); btn.setAttribute('aria-label', 'Чат з консультантом'); btn.appendChild(el('i'));
    var pan = el('div', 'npwc-p');
    var head = el('div', 'npwc-h'); var hb = el('div'); hb.appendChild(el('b', '', TXT.title)); hb.appendChild(el('small', '', TXT.sub));
    var x = el('button', 'npwc-x', '×'); x.setAttribute('aria-label', 'Закрити');
    head.appendChild(hb); head.appendChild(x);
    var list = el('div', 'npwc-l'), quick = el('div', 'npwc-q');
    var form = el('form', 'npwc-f'), ta = el('textarea'), send = el('button', '', '➤');
    ta.placeholder = 'Напишіть питання…'; send.type = 'submit'; send.setAttribute('aria-label', 'Надіслати');
    form.appendChild(ta); form.appendChild(send);
    pan.appendChild(head); pan.appendChild(list); pan.appendChild(quick); pan.appendChild(form);
    TXT.quick.forEach(function (q) {
      var b = el('button', '', q); b.type = 'button'; b.onclick = function () { ask(q); }; quick.appendChild(b);
    });
    function linkify(node, text) {
      String(text).split(/(https?:\/\/[^\s)]+)/).forEach(function (part, i) {
        if (i % 2) { var a = el('a', '', /doctor(son|deco)\.com\.ua/.test(part) ? 'відкрити товар' : part); a.href = part; a.target = '_blank'; a.rel = 'noopener'; node.appendChild(a); }
        else node.appendChild(document.createTextNode(part));
      });
    }
    function draw() {
      list.innerHTML = '';
      var g = el('div', 'npwc-m a'); g.textContent = TXT.hello;
      list.appendChild(g);
      st.m.forEach(function (m) {
        var d = el('div', 'npwc-m ' + m.r); linkify(d, m.t); list.appendChild(d);
        if (m.p && m.p.length) {
          var box = el('div', 'npwc-pr');
          m.p.forEach(function (x) {
            if (!/^https:\/\/(www\.)?doctor(son|deco)\.com\.ua\//.test(x.u || '')) return;
            var a = el('a'); a.href = x.u; a.target = '_blank'; a.rel = 'noopener';
            var t = el('span'); t.appendChild(el('b', '', x.n)); t.appendChild(el('small', '', (x.s ? x.s + ' · ' : '') + fmtUAH(x.p) + ' грн'));
            a.appendChild(t); a.appendChild(el('em', '', 'Відкрити →')); box.appendChild(a);
          });
          list.appendChild(box);
        }
      });
      quick.style.display = st.m.length ? 'none' : '';
      list.scrollTop = list.scrollHeight;
    }
    var busy = false, typing = null;
    function ask(t) {
      t = String(t || '').trim(); if (!t || busy) return;
      st.m.push({ r: 'u', t: t }); save(); draw(); ta.value = '';
      busy = true; typing = el('div', 'npwc-m a npwc-t', 'друкує…'); list.appendChild(typing); list.scrollTop = list.scrollHeight;
      fetch(MONO_API + '/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid: st.sid, messages: st.m.slice(-20).map(function (m) { return { r: m.r, t: m.t }; }), page: (document.title || '') + ' — ' + location.pathname, human: st.human > Date.now() }) })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (j && j.reply) st.m.push({ r: 'a', t: j.reply, p: (j.products || []).slice(0, 3) }); if (j && j.wait) { st.wait = Date.now() + 30000; st.waitN = st.m.length; } })
        .catch(function () { st.m.push({ r: 'a', t: 'Зв’язок перервався. Спробуйте ще раз або телефонуйте +38 (050) 403 33 44.' }); })
        .then(function () { busy = false; st.last = Date.now(); save(); draw(); });
    }
    function poll() {
      if (!st.m.length || Date.now() - (st.last || 0) > 3 * 3600000) return;
      fetch(MONO_API + '/chat-poll?sid=' + st.sid + '&after=' + (st.after || 0)).then(function (r) { return r.json(); }).then(function (j) {
        var items = (j && j.items) || [];
        if (!items.length) return;
        items.forEach(function (it) { st.m.push({ r: 'm', t: it.t }); st.after = Math.max(st.after || 0, it.ts); });
        st.human = Date.now() + 30 * 60000; st.last = Date.now(); save(); draw();
        if (!pan.classList.contains('on')) { pan.classList.add('on'); st.open = true; save(); }
      }).catch(function () {});
    }
    setInterval(function () { if (!document.hidden) poll(); }, 8000);
    // Менеджер не відповів за 30 с — просимо телефон (один раз)
    setInterval(function () {
      if (!st.wait) return;
      if (st.m.slice(st.waitN || 0).some(function (m) { return m.r === 'm'; })) { st.wait = 0; save(); return; }
      if (!document.hidden) poll();
      if (Date.now() < st.wait) return;
      st.wait = 0;
      st.m.push({ r: 'a', t: 'Менеджер зараз розмовляє з іншим клієнтом. Залиште, будь ласка, ваш номер телефону — передзвонимо найближчим часом. Або телефонуйте ' + '+38 (050) 403 33 44.' });
      save(); draw();
      if (!pan.classList.contains('on')) { pan.classList.add('on'); st.open = true; save(); }
    }, 3000);
    function toggle(on) { pan.classList.toggle('on', on); st.open = on; save(); if (on) { draw(); setTimeout(function () { ta.focus(); }, 50); } }
    btn.onclick = function () { toggle(!pan.classList.contains('on')); };
    x.onclick = function () { toggle(false); };
    form.onsubmit = function (e) { e.preventDefault(); ask(ta.value); };
    ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(ta.value); } });
    document.body.appendChild(btn); document.body.appendChild(pan);
    if (st.open) toggle(true);
    window.npwChatOpen = function (q) { toggle(true); if (q) ask(q); };
    initHotVisitor();
    loadTawkHidden();
  }

  // Tawk лишаємо прихованим (сайт ховає його віджет) — для перегляду відвідувачів, поки «Гарячий відвідувач» не замінить його повністю
  function loadTawkHidden() {
    if (window.Tawk_API && window.Tawk_API.__loaded) return;
    var done = false, ev = ['scroll', 'pointerdown', 'touchstart', 'keydown', 'mousemove'];
    function load() {
      if (done) return; done = true;
      ev.forEach(function (e) { window.removeEventListener(e, load, true); });
      window.Tawk_API = window.Tawk_API || {}; window.Tawk_API.__loaded = true; window.Tawk_LoadStart = new Date();
      var sc = document.createElement('script');
      sc.async = true; sc.src = 'https://embed.tawk.to/62d44c82b0d10b6f3e7cc75f/1g86klo5f';
      sc.charset = 'UTF-8'; sc.setAttribute('crossorigin', '*');
      document.head.appendChild(sc);
    }
    ev.forEach(function (e) { window.addEventListener(e, load, { capture: true, passive: true, once: true }); });
    setTimeout(load, 12000);
  }

  /* «Гарячий відвідувач»: лічильник переглядів у браузері, одне повідомлення в Telegram за сесію */
  function initHotVisitor() {
    var K = 'npwHot', v, staff = /[?&#]staff=(\d)/.exec(location.search + location.hash);
    try {
      if (staff) {
        if (staff[1] === '1') localStorage.setItem('npwStaff', '1'); else localStorage.removeItem('npwStaff');
        var tip = document.createElement('div');
        tip.textContent = staff[1] === '1' ? '✅ Цей пристрій позначено як «свій» — сповіщень «Гарячий відвідувач» про вас не буде' : 'Позначку «свій» знято';
        tip.style.cssText = 'position:fixed;left:50%;top:20px;transform:translateX(-50%);z-index:2147483647;background:#00050D;color:#fff;padding:14px 20px;border-radius:10px;font:15px/1.4 sans-serif;max-width:90vw;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.3)';
        (document.body || document.documentElement).appendChild(tip); setTimeout(function () { tip.remove(); }, 6000);
      }
      if (localStorage.getItem('npwStaff') === '1') return;
    } catch (e) {}
    try { v = JSON.parse(sessionStorage.getItem(K) || 'null'); } catch (e) { v = null; }
    if (!v) {
      var n = 1; try { n = (parseInt(localStorage.getItem('npwVisits'), 10) || 0) + 1; localStorage.setItem('npwVisits', String(n)); } catch (e) {}
      var ref = document.referrer && !/doctor(son|deco)\.com\.ua/.test(document.referrer) ? document.referrer.replace(/^https?:\/\//, '').split('/')[0] : '';
      var utm = /[?&]utm_source=([^&]+)/.exec(location.search); if (utm) ref = decodeURIComponent(utm[1]) + (ref ? ' / ' + ref : '');
      if (/[?&]gclid=/.test(location.search)) ref = 'Google Ads' + (ref ? ' / ' + ref : '');
      v = { pages: [], sent: false, visits: n, ref: ref || 'прямий захід' };
    }
    var prod = !!document.querySelector('.good-page, [itemtype*="Product"], .product-page, .good-card-page, .product-info') || /\/catalog\/[^/]+\/[^/]+/.test(location.pathname);
    var t0 = Date.now(), title = (document.title || location.pathname).split('|')[0].trim().slice(0, 100);
    v.pages.push({ t: title, p: prod ? 1 : 0, s: 0 }); v.pages = v.pages.slice(-15);
    function save() { try { sessionStorage.setItem(K, JSON.stringify(v)); } catch (e) {} }
    save();
    function fire(why) {
      if (v.sent) return; v.sent = true;
      v.pages[v.pages.length - 1].s = (Date.now() - t0) / 1000; save();
      fetch(MONO_API + '/visit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
        body: JSON.stringify({ why: why, pages: v.pages, ref: v.ref, visits: v.visits, now: title, device: /Mobi|Android/i.test(navigator.userAgent) ? 'телефон' : 'комп’ютер' }) }).catch(function () {});
    }
    var products = v.pages.filter(function (p) { return p.p; }).length;
    if (products >= 3) fire('views');
    else if (v.visits > 1 && products >= 1) fire('back');
    if (prod) setTimeout(function () { if (!document.hidden) fire('long'); }, 90000);
    document.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('.buy, .to-cart, .good-btn_js, .add-to-cart, [class*="cart"] button, button[class*="buy"], .btn-buy, [data-action*="cart"]')) fire('cart');
    }, true);
    window.addEventListener('pagehide', function () { v.pages[v.pages.length - 1].s = (Date.now() - t0) / 1000; save(); });
  }

  /* ---------- «Залишилось лише N шт.» (залишки з docs/np/stock.json, оновлюється кожні 3 год) ---------- */
  function initStockLeft() {
    if (window.__npwStock) return;
    var son = /doctorson\.com\.ua$/.test(location.hostname);
    var host, getId;
    if (son) {
      host = function () { return document.querySelector('.good-page__stock'); };
      // лише id самого товару сторінки: input[name=good_id] у картках «Популярне»/«Рекомендуємо» (.good) не рахуємо
      getId = function () {
        var i = [].filter.call(document.querySelectorAll('input[name="good_id"]'), function (x) { return !x.closest('.good, .npw-recs, .npw-rv'); })[0];
        return i && i.value;
      };
    } else {
      host = function () { return document.querySelector('.good-page-info .good_status.status_available'); };
      getId = function () { var b = document.querySelector('.good-page-info [data-id]'); return b && b.getAttribute('data-id'); };
    }
    if (!host() || !getId()) return;
    window.__npwStock = true;
    var hh = Math.floor(Date.now() / 3600000);
    var url = 'https://ikurilo-arch.github.io/doctorson-feeds/np/stock.json?h=' + hh;
    // doctorson завжди пише «Є в наявності» — для карток під замовлення (docs/np/order_only.json) показуємо правду
    var ooP = son ? fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/order_only.json?h=' + hh).then(function (r) { return r.json(); }).catch(function () { return {}; }) : Promise.resolve({});
    Promise.all([fetch(url).then(function (r) { return r.json(); }), ooP]).then(function (res) {
      var data = res[0], oo = (res[1] && res[1].s) || {};
      var map = (son ? data.s : data.d) || {};
      var h0 = host(), origText = h0 ? h0.firstChild && h0.firstChild.nodeType === 3 ? h0.firstChild.nodeValue : h0.textContent : '';
      function draw() {
        // DoctorDeco: статус є і в основному блоці, і в липкій мобільній панелі — бейдж у кожен
        if (!son) { [].forEach.call(document.querySelectorAll('.good-page-info .good_status.status_available'), function (x) { drawIn(x); }); return; }
        drawIn(host());
      }
      function drawIn(h) {
        if (!h) return;
        var old = h.querySelector('.npw-left'); if (old) old.remove();
        if (son) {
          var isOO = !!oo[getId()] && !map[getId()];
          [].forEach.call(h.childNodes, function (c) { if (c.nodeType === 3 && c.nodeValue.trim()) c.nodeValue = isOO ? 'Під замовлення · доставка ' + (oo[getId()] === 'samoa' ? 'близько 2 місяців' : 'до 1 місяця') : origText; });
          h.style.color = isOO ? '#E0A44A' : '';
          if (isOO) return;
        }
        var n = map[getId()];
        if (!n) return;
        var few = typeof n === 'number' && n <= 3;
        var sp = document.createElement('span');
        sp.className = 'npw-left';
        sp.textContent = few ? 'Залишилось лише ' + n + ' шт.' : 'на складі ' + n + ' шт.';
        sp.style.cssText = 'display:inline-block;margin-left:10px;padding:2px 10px;border-radius:12px;font-size:14px;' +
          'font-weight:600;line-height:1.5;white-space:nowrap;' +
          (few ? 'color:#fff;background:#C0392B' : 'color:#2E9E5B;background:transparent;border:1px solid #2E9E5B');
        h.appendChild(sp);
      }
      draw(); if (!son) { setTimeout(draw, 1500); setTimeout(draw, 4000); }
      document.addEventListener('click', function (ev) {
        if (ev.target.closest && ev.target.closest('.js_variaty_good_input')) { setTimeout(draw, 80); setTimeout(draw, 600); }
      });
    }).catch(function () {});
  }

  /* ---------- doctorson: «З цим матрацом радимо» — наматрацник + подушки за ціною матраца (docs/np/recs.json) ---------- */
  function initSonRecs() {
    if (!/doctorson\.com\.ua$/.test(location.hostname) || window.__npwRecs) return;
    var h1 = document.querySelector('.good-page__title');
    var btns = document.querySelector('.good-page__buttons');
    var priceBox = document.querySelector('.good-page__price');
    if (!h1 || !btns || !priceBox) return;
    var title = h1.textContent;
    if (!/матрац/i.test(title) || /наматрац|топер|чохол/i.test(title)) return;
    window.__npwRecs = true;
    if (!document.getElementById('npw-recs-css')) {
      var st = document.createElement('style'); st.id = 'npw-recs-css';
      st.textContent = '.npw-recs{margin:18px 0 6px;padding:14px;border:1px solid #3a3528;border-radius:12px;background:#111}' +
        '.npw-recs h3{margin:0 0 10px;font-size:17px;font-weight:600;color:#C5B584}' +
        '.npw-recs-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;max-width:440px}' +
        '.npw-rec{display:flex;flex-direction:column;gap:5px;padding:7px;border-radius:10px;background:#1b1b1b;' +
        'border:1px solid #2c2c2c;text-decoration:none;color:#eee}' +
        '.npw-rec img{display:block;width:100%;height:auto;aspect-ratio:1/1;flex:0 0 auto;object-fit:contain;background:#fff;border-radius:6px}' +
        '.npw-rec-k{font-size:11px;color:#C5B584;text-transform:uppercase;letter-spacing:.04em}' +
        '.npw-rec-n{font-size:13px;line-height:1.3;color:#eee;min-height:2.6em;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}' +
        '.npw-rec-p{font-size:15px;font-weight:700;color:#fff}' +
        '.npw-rec-b{margin-top:auto;text-align:center;padding:6px 4px;border-radius:8px;background:#C5B584;color:#111;font-size:13px;font-weight:600}' +
        '.npw-bun{margin-top:12px;padding:12px;border-radius:10px;background:#1b1b1b;border:1px dashed #C5B584;max-width:440px}' +
        '.npw-bun-t{font-size:14px;color:#eee;margin-bottom:6px}.npw-bun-p{margin-bottom:10px;color:#fff}.npw-bun-p s{color:#888;font-size:14px}' +
        '.npw-bun-p b{font-size:20px;margin:0 6px}.npw-bun-p span{display:inline-block;padding:2px 8px;border-radius:6px;background:#c62828;color:#fff;font-size:13px;font-weight:600}' +
        '.npw-bun-go{width:100%;padding:11px;border:0;border-radius:8px;background:#C5B584;color:#111;font-size:15px;font-weight:700;cursor:pointer}.npw-bun-go:disabled{opacity:.7}' +
        '@media (hover:hover){.npw-rec:hover{border-color:#C5B584}}';
      document.head.appendChild(st);
    }
    var box = document.createElement('div'); box.className = 'npw-recs';
    var why = document.querySelector('.npw-why'); (why || btns).after(box);
    function curPrice() {
      var a = priceBox.querySelector('.action');
      return Math.round(parseSum((a || priceBox).textContent));
    }
    function curSize() {
      var sel = document.querySelector('.js_good_variants_select');
      var m = ((sel && sel.textContent) + ' ' + title).match(/(\d{2,3})\s*[xх×*]\s*(\d{2,3})/i);
      return m ? m[1] + 'x' + m[2] : null;
    }
    fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/recs.json?h=' + Math.floor(Date.now() / 3600000))
      .then(function (r) { return r.json(); }).then(function (d) {
        function card(id, kind) {
          var x = d.items[id]; if (!x) return '';
          return '<a class="npw-rec" href="' + x.u + '"><span class="npw-rec-k">' + kind + '</span>' +
            (x.i ? '<img loading="lazy" src="' + x.i + '" alt="">' : '') +
            '<span class="npw-rec-n">' + x.n.replace(/</g, '&lt;') + '</span>' +
            '<span class="npw-rec-p">' + x.p.toLocaleString('uk-UA') + ' ₴</span><span class="npw-rec-b">Переглянути</span></a>';
        }
        function draw() {
          var p = curPrice(); if (!p) { box.style.display = 'none'; return; }
          var ti = 0; while (ti < d.tiers.length - 1 && p > d.tiers[ti].max) ti++;
          var t = d.tiers[ti], sz = curSize(), prot = sz && t.prot[sz];
          if (!prot && sz) {  /* потрібного розміру немає — найближчий рівень з цим розміром */
            for (var k = 1; k < d.tiers.length && !prot; k++) {
              prot = (d.tiers[ti - k] && d.tiers[ti - k].prot[sz]) || (d.tiers[ti + k] && d.tiers[ti + k].prot[sz]);
            }
          }
          var pick = (prot ? [prot] : []).concat(t.pil.slice(0, prot ? 1 : 2)).filter(function (i) { return d.items[i] && d.items[i].a !== false; });
          var html = (prot ? card(prot, 'Наматрацник') : '') + t.pil.slice(0, prot ? 1 : 2).map(function (i) { return card(i, 'Подушка'); }).join('');
          var full = p + pick.reduce(function (a, i) { return a + d.items[i].p; }, 0), disc = Math.round(full * 0.07);
          var bun = pick.length ? '<div class="npw-bun"><div class="npw-bun-t">Матрац + ' + pick.map(function (i) { return i === prot ? 'наматрацник' : 'подушка'; }).join(' + ') + '</div>' +
            '<div class="npw-bun-p"><s>' + full.toLocaleString('uk-UA') + ' ₴</s> <b>' + (full - disc).toLocaleString('uk-UA') + ' ₴</b> <span>−7% · економія ' + disc.toLocaleString('uk-UA') + ' ₴</span></div>' +
            '<button type="button" class="npw-bun-go">Купити комплект −7%</button></div>' : '';
          box.innerHTML = html ? '<h3>З цим матрацом радимо</h3><div class="npw-recs-list">' + html + '</div>' + bun : '';
          box.style.display = html ? '' : 'none';
          var go = box.querySelector('.npw-bun-go');
          if (go) go.onclick = function () {
            var main = [].filter.call(document.querySelectorAll('input[name="good_id"]'), function (x) { return !x.closest('.good, .npw-recs, .npw-rv'); })[0];
            var $ = window.jQuery, rt = window.routes;
            if (!main || !$ || !rt || !rt.addToCart) { location.href = d.items[pick[0]].u; return; }
            var ids = [main.value].concat(pick), names = [title.trim()].concat(pick.map(function (i) { return d.items[i].n; }));
            go.disabled = true; go.textContent = 'Додаємо…';
            (function next(k) {
              if (k >= ids.length) {
                try { localStorage.setItem(BUNDLE_KEY, JSON.stringify({ ids: ids, names: names, full: full, disc: disc, at: Date.now() })); } catch (e) {}
                if (typeof gtag === 'function') try { gtag('event', 'add_to_cart', { items: ids.map(function (x) { return { item_id: x }; }), value: full - disc, currency: 'UAH' }); } catch (e) {}
                location.href = (/^\/ru(\/|$)/.test(location.pathname) ? '/ru' : '/uk') + '/catalog/cart';
                return;
              }
              $.post(rt.addToCart, { good_id: ids[k] }).always(function () { go.textContent = 'Додаємо ' + (k + 1) + '/' + ids.length; next(k + 1); });
            })(0);
          };
        }
        draw();
        document.addEventListener('click', function (ev) {
          if (ev.target.closest && ev.target.closest('.js_variaty_good_input')) { setTimeout(draw, 100); setTimeout(draw, 700); }
        });
      }).catch(function () { box.remove(); });
  }

  /* ---------- doctordeco: працюємо лише онлайн — прибираємо старі адреси шоурумів (Глибочицька / Клочківська) ---------- */
  function initDecoOnline() {
    if (!/doctordeco\.com\.ua$/.test(location.hostname)) return;
    var T = 'Працюємо онлайн · доставка по всій Україні безкоштовно';
    [].forEach.call(document.querySelectorAll('.social-mobile-name, .footer-address-name, .contact-address'), function (n) {
      if (!/Глибочицька|Клочківська|Глубочицкая|Клочковская/.test(n.textContent)) return;
      n.innerHTML = '<p>' + T + '</p>';
      var h = n.parentNode && n.parentNode.querySelector('.contact-content-name');
      if (h) h.textContent = 'Онлайн-магазин';
    });
  }

  /* ---------- обидва сайти: умови оплати/повернення — лише онлайн, брак за рахунок продавця ---------- */
  function initPolicyPages() {
    var path = location.pathname;
    function each(sel, fn) { [].forEach.call(document.querySelectorAll(sel), fn); }
    if (/garantiya-i-vozvrat/.test(path)) {
      each('li', function (li) {
        if (/неналежної якості транспортні витрати покриваються клієнтом/.test(li.textContent))
          li.textContent = 'Транспортні витрати: при поверненні товару неналежної якості доставку оплачує продавець. При поверненні товару належної якості доставку оплачує покупець.';
      });
      each('p', function (p) {
        if (/^\s*Повернення товару можна зробити за адресою, обумовленою продавцем/.test(p.textContent))
          p.textContent = 'Зателефонуйте або напишіть нам (+38 050 403 33 44) — менеджер надішле адресу відділення Нової пошти для відправки. Ми працюємо онлайн, шоуруму немає.';
      });
    }
    if (/oplata-i-dostavka/.test(path)) {
      each('li', function (li) {
        var t = li.textContent;
        if (/Оплата в магазині|Оплата в шоурумі/.test(t)) li.parentNode.removeChild(li);
        else if (/^\s*Оплата при доставці/.test(t))
          li.innerHTML = '<span style="color:#c5b584"><strong>Оплата при отриманні:</strong></span> накладений платіж у відділенні або поштоматі Нової пошти — оглядаєте товар і тоді оплачуєте.';
      });
      if (/doctordeco\.com\.ua$/.test(location.hostname) && !document.getElementById('npw-returns')) {
        var blocks = document.querySelectorAll('.addition_multicol_content'), last = blocks[blocks.length - 1];
        if (last) {
          var d = document.createElement('div');
          d.id = 'npw-returns'; d.className = 'addition addition_multicol_content';
          d.innerHTML = '<div class="additions_inner"><div class="additions_block"><h3 class="additions_title">Обмін та повернення</h3><div class="description" style="color:#000"><ul>' +
            '<li><b>Товар належної якості</b> можна повернути або обміняти протягом 14 днів з дня отримання, якщо він не був у використанні та збережено товарний вигляд, упаковку й комплектність. Доставку в такому разі оплачує покупець.</li>' +
            '<li><b>Товар неналежної якості (брак)</b> — повідомте нам протягом гарантійного строку й надішліть фото дефекту: замінимо товар або повернемо кошти, доставку оплачує продавець.</li>' +
            '<li><b>Не підлягають поверненню</b> меблі та інші товари, виготовлені під індивідуальне замовлення (індивідуальний розмір, тканина, оздоблення).</li>' +
            '<li><b>Кошти</b> повертаємо тим самим способом, яким було оплачено замовлення, у строки, встановлені законом.</li>' +
            '<li><b>Гарантія:</b> світильники EGLO та Ideal Lux — 12 місяців, меблі Giorgio Casa — 12 місяців, на інші товари — гарантія виробника, вказана на сторінці товару.</li>' +
            '<li><b>Як оформити:</b> +38 050 403 33 44 або Telegram — менеджер надішле інструкцію та адресу відділення Нової пошти. Ми працюємо онлайн, по всій Україні.</li>' +
            '</ul></div></div></div>';
          last.parentNode.insertBefore(d, last.nextSibling);
        }
      }
    }
  }

  /* ---------- doctorson, кошик: плашка «Комплект −7%», якщо всі товари комплекту в кошику ---------- */
  function initSonCartBundle() {
    if (!/doctorson\.com\.ua$/.test(location.hostname) || !/\/catalog\/cart\/?$/.test(location.pathname) || document.querySelector('.npw-bunote')) return;
    var b = null;
    try { b = JSON.parse(localStorage.getItem(BUNDLE_KEY) || 'null'); } catch (e) {}
    if (!b || Date.now() - (b.at || 0) > 3 * 864e5) return;
    var page = document.body.innerText.replace(/\s+/g, ' ');
    if (!b.ids.every(function (id) { return new RegExp('Код:\\s*' + id + '\\b').test(page); })) {
      initSonCartBundle.n = (initSonCartBundle.n || 0) + 1;
      if (initSonCartBundle.n < 6) setTimeout(initSonCartBundle, 1200);
      return;
    }
    css();
    var n = el('div', 'npw-bunote');
    n.innerHTML = '🎁 <b>Комплект −7%</b>: економія <b>' + b.disc.toLocaleString('uk-UA') + ' ₴</b> — до сплати <b>' + (b.full - b.disc).toLocaleString('uk-UA') +
      ' ₴</b>. Менеджер врахує знижку при підтвердженні замовлення.';
    var tot = document.querySelector('.cart__total, .cart-total, [class*="cart"] [class*="total"]');
    var btn = [].filter.call(document.querySelectorAll('a, button'), function (x) { return /оформити замовлення|оформить заказ/i.test(x.textContent); })[0];
    if (btn && btn.closest('a')) btn = btn.closest('a');
    var host = (btn && btn.parentNode) || tot;
    if (host) host.insertBefore(n, btn && btn.parentNode === host ? btn : host.firstChild); else return;
    n.style.marginTop = '12px';
  }

  /* ---------- doctorson: слайдер не дублює товари, якщо їх менше, ніж місць (напр. 2 «Популярні» на 3 місця) ---------- */
  function initSonNoDupSlider() {
    if (!/doctorson\.com\.ua$/.test(location.hostname)) return;
    function fix() {
      document.querySelectorAll('.swiper, .swiper-container').forEach(function (el) {
        var sw = el.swiper;
        if (!sw || el.__npwNoDup || sw.destroyed || !sw.params || !sw.params.loop) return;
        var real = el.querySelectorAll(':scope > .swiper-wrapper > .swiper-slide:not(.swiper-slide-duplicate)').length;
        var spv = sw.params.slidesPerView;
        if (typeof spv !== 'number' || real > Math.floor(spv)) return;
        el.__npwNoDup = true;
        try { sw.destroy(false, false); } catch (e) {}
        el.querySelectorAll(':scope > .swiper-wrapper > .swiper-slide-duplicate').forEach(function (d) { d.remove(); });
        var w = el.querySelector('.swiper-wrapper'); if (w) w.style.transform = 'none';
        var box = el.parentElement;
        for (var k = 0; k < 3 && box; k++, box = box.parentElement) {
          var arr = box.querySelectorAll('[class*="prev"]:not(.swiper-slide), [class*="next"]:not(.swiper-slide)');
          if (arr.length) { arr.forEach(function (a) { a.style.visibility = 'hidden'; }); break; }
        }
      });
    }
    window.__npwNoDupFix = fix;
    function later() { if (!window.__npwPopPending) fix(); }
    setTimeout(later, 1200); setTimeout(later, 3500); window.addEventListener('load', function () { setTimeout(later, 300); });
  }

  /* ---------- doctorson: «Популярні товари» = що справді купують за 30 днів (docs/np/popular.json, make_popular.py) ---------- */
  function initSonPopular() {
    if (!/doctorson\.com\.ua$/.test(location.hostname)) return;
    var el = document.querySelector('.js_popular');
    if (!el) return;
    window.__npwPopPending = true;
    function done() { window.__npwPopPending = false; if (window.__npwNoDupFix) window.__npwNoDupFix(); }
    function model(u) { return String(u || '').split('?')[0].replace(/\/$/, '').split('/').pop().replace(/-\d{2,3}-(x|h|х)-\d{2,3}.*$/, ''); }
    function times(c) { var m = c % 10, h = c % 100; return c + (m >= 2 && m <= 4 && (h < 12 || h > 14) ? ' рази' : ' разів'); }
    fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/popular.json?h=' + Math.floor(Date.now() / 3600000))
      .then(function (r) { return r.json(); }).then(function (d) {
        var list = (d && d.son) || [];
        if (!list.length) return done();
        var tries = 0;
        (function wait() {
          var sw = el.swiper;
          if (!sw && ++tries < 40) return setTimeout(wait, 150);
          var wrap = el.querySelector(':scope > .swiper-wrapper');
          var orig = wrap ? [].slice.call(wrap.querySelectorAll(':scope > .swiper-slide:not(.swiper-slide-duplicate)')) : [];
          if (!orig.length) return done();
          var tmpl = orig[0];
          var mine = list.map(function (x) { return model(x.u); });
          var cards = list.map(function (x) {
            var c = tmpl.cloneNode(true);
            c.classList.remove('swiper-slide-active', 'swiper-slide-next', 'swiper-slide-prev');
            c.removeAttribute('style'); c.removeAttribute('data-swiper-slide-index');
            c.querySelectorAll('a[href]').forEach(function (a) { a.href = x.u; });
            c.querySelectorAll('picture source').forEach(function (so) { so.remove(); });
            var im = c.querySelector('img'); if (im) { im.src = x.i; im.alt = im.title = x.n; im.removeAttribute('srcset'); }
            var t = c.querySelector('.good__title'); if (t) t.textContent = x.n;
            var tg = c.querySelector('.good__tags');
            if (tg) tg.innerHTML = '<span class="good__tags-item good__tags-item_top">ХІТ ПРОДАЖІВ</span>';
            var rt = c.querySelector('.good__rating'); if (rt) { rt.innerHTML = ''; rt.style.minHeight = '24px'; }
            var ds = c.querySelector('.good__desk');
            c.setAttribute('data-npw-pop', '1'); if (ds) ds.setAttribute('data-npw-spec', '1');
            if (ds) ds.textContent = x.c >= 2 ? 'Купили ' + times(x.c) + ' за останній місяць.' : 'Цю модель зараз купують у Doctor Son.';
            var pr = c.querySelector('.good__price'); if (pr) pr.innerHTML = '<span class="small"></span> ' + fmtUAH(x.p) + ' грн';
            var gi = c.querySelector('input[name="good_id"]'); if (gi) gi.value = x.id;
            return c;
          });
          var rest = orig.filter(function (o) {
            var a = o.querySelector('a.good__title, a[href]');
            return !a || mine.indexOf(model(a.getAttribute('href'))) < 0;
          });
          var all = cards.length >= 3 ? cards.slice(0, 6) : cards.concat(rest).slice(0, 10);
          var live = sw && !sw.destroyed, loop = live && sw.params.loop;
          if (loop && typeof sw.loopDestroy === 'function') sw.loopDestroy();
          wrap.querySelectorAll(':scope > .swiper-slide').forEach(function (o) { o.remove(); });
          all.forEach(function (c) { wrap.appendChild(c); });
          if (live) {
            if (loop && typeof sw.loopCreate === 'function') sw.loopCreate();
            sw.update();
            if (loop && typeof sw.slideToLoop === 'function') sw.slideToLoop(0, 0, false); else sw.slideTo(0, 0, false);
          }
          el.__npwNoDup = false;
          done();
        })();
      }).catch(done);
  }

  /* ---------- doctordeco: «Лампи до світильника» + «Інші товари серії» (дані беруться з самого сайту: характеристики, сторінка серії, пошук) ---------- */
  function initDecoXsell() {
    if (!/doctordeco\.com\.ua$/.test(location.hostname)) return;
    var info = document.querySelector('.good-page-info');
    var h1 = document.querySelector('h1.good-page-title');
    if (!info || !h1 || document.querySelector('.npw-xs')) return;
    var title = h1.textContent.replace(/\s+/g, ' ').trim();
    var idEl = document.querySelector('.good-page-info [data-id]');
    var curId = idEl ? idEl.getAttribute('data-id') : '';
    var chars = {}, seriesHref = '';
    document.querySelectorAll('.goods-characteristics-item').forEach(function (it) {
      var t = it.querySelector('.goods-characteristics-title'), v = it.querySelector('.goods-characteristics-name');
      if (!t || !v) return;
      var k = t.textContent.replace(/[:\s]+$/, '').trim();
      if (!(k in chars)) chars[k] = v.textContent.replace(/\s+/g, ' ').trim();
      var a = v.querySelector('a[href]');
      if (k === 'Серія' && a && !seriesHref) seriesHref = a.href;
    });

    /* --- лампи --- */
    var SOCK = '(E27|E14|GU10|G9|G4|GU5[.,]3|R7S|GX53|E40|GY6[.,]35|Е27|Е14|Е40)';
    var bulb = null, src = chars['Джерело світла'] || '';
    var m = src.match(new RegExp(SOCK + '\\s*(?:max)?\\s*(\\d+)\\s*[xх×]\\s*([\\d.,]+)\\s*W', 'i'));
    if (m) bulb = { s: m[1], n: +m[2], w: m[3] };
    else {
      var body = [].map.call(document.querySelectorAll('.good-page-desc'), function (d) { return d.textContent; }).join(' ');
      m = body.match(new RegExp('\\/(\\d+)\\s+([\\d.,]+)\\s*W\\s+' + SOCK, 'i'));
      if (m) bulb = { s: m[3], n: +m[1], w: m[2] };
    }
    if (bulb && /так|в комплект|входять/i.test(chars['Лампи у комплекті'] || '')) bulb = null;
    if (bulb) bulb.s = bulb.s.replace(/Е/g, 'E').replace(',', '.').toUpperCase();

    /* --- серія --- */
    var seriesName = (chars['Серія'] || '').replace(/\s*collection\s*$/i, '').trim(), seriesUrl = '', seriesRe = null;
    if (seriesHref) seriesUrl = seriesHref;
    else {
      var mm = title.match(/\b([A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)?)\s+([A-Z][A-Z0-9'’-]{2,}(?:\s+(?:[A-Z][A-Z0-9'’-]{1,}|\d{1,2}))*)\s+(\d{4,}|[A-Z]{0,3}\d{4,}\S*)\s*$/);
      if (mm) {
        seriesName = mm[2];
        seriesUrl = '/uk/search?search=' + encodeURIComponent(mm[2].split(' ')[0]);
        seriesRe = new RegExp('\\b' + mm[1] + '\\s+' + mm[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+\\S*\\d{4,}', 'i');
      }
    }
    if (!bulb && !seriesUrl) return;

    if (!document.getElementById('npw-xs-css')) {
      var st = document.createElement('style'); st.id = 'npw-xs-css';
      st.textContent = '.npw-xs{margin:22px 0 4px;display:flex;flex-direction:column;gap:18px}' +
        '.npw-xs h3{margin:0 0 4px;font-size:18px;font-weight:600;color:#222}' +
        '.npw-xs-note{font-size:14px;color:#555;margin:0 0 10px}' +
        '.npw-xs-list{display:flex;gap:10px;overflow-x:auto;padding-bottom:6px;scroll-snap-type:x mandatory}' +
        '.npw-xs-c{flex:0 0 150px;scroll-snap-align:start;display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid #e6e6e6;border-radius:10px;background:#fff}' +
        '.npw-xs-c a{color:#222;text-decoration:none}' +
        '.npw-xs-c img{width:100%;aspect-ratio:1/1;object-fit:contain;display:block}' +
        '.npw-xs-n{font-size:13px;line-height:1.3;min-height:3.9em;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}' +
        '.npw-xs-p{font-size:15px;font-weight:700;color:#222}' +
        '.npw-xs-b{margin-top:auto;border:0;border-radius:8px;background:#222;color:#fff;font-size:13px;font-weight:600;padding:8px 6px;cursor:pointer}' +
        '.npw-xs-b:hover{background:#444}';
      document.head.appendChild(st);
    }
    var box = document.createElement('div'); box.className = 'npw-xs';
    info.appendChild(box);

    function tiles(url) {
      return fetch(url, { credentials: 'same-origin' }).then(function (r) { return r.text(); }).then(function (html) {
        var doc = new DOMParser().parseFromString(html, 'text/html'), seen = {}, out = [];
        doc.querySelectorAll('.js__good_tile_item[data-id]').forEach(function (t) {
          var id = t.getAttribute('data-id'), a = t.querySelector('a.good-tile-link');
          if (!a || seen[id]) return; seen[id] = 1;
          var img = t.querySelector('img'), pr = t.querySelector('.good-tile-bottom .price') || t.querySelector('.price');
          var name = a.textContent.replace(/\s+/g, ' ').trim();
          out.push({ id: id, n: name, u: a.href, i: img ? img.getAttribute('src') : '', p: pr ? pr.textContent.replace(/\s+/g, ' ').trim() : '' });
        });
        return out;
      }).catch(function () { return []; });
    }
    function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
    var NOIMG = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#f4f4f4"/><path d="M50 22a18 18 0 0 0-10 33c2 1.5 3 3.5 3 6v3h14v-3c0-2.5 1-4.5 3-6a18 18 0 0 0-10-33z" fill="none" stroke="#bbb" stroke-width="3"/><path d="M43 70h14M45 76h10" stroke="#bbb" stroke-width="3" stroke-linecap="round"/></svg>');
    function section(head, note, list) {
      var d = document.createElement('div');
      d.innerHTML = '<h3>' + esc(head) + '</h3>' + (note ? '<div class="npw-xs-note">' + esc(note) + '</div>' : '') +
        '<div class="npw-xs-list">' + list.map(function (x) {
          return '<div class="npw-xs-c"><a href="' + esc(x.u) + '">' + '<img loading="lazy" src="' + esc(x.i || NOIMG) + '" alt="" onerror="this.onerror=null;this.src=\'' + NOIMG + '\'">' +
            '<div class="npw-xs-n">' + esc(x.n) + '</div></a><div class="npw-xs-p">' + esc(x.p) + '</div>' +
            '<button type="button" class="npw-xs-b good-btn_js" data-id="' + esc(x.id) + '">Купити</button></div>';
        }).join('') + '</div>';
      return d;
    }

    var jobs = [];
    if (bulb) {
      jobs.push(tiles('/uk/search?search=' + encodeURIComponent('лампа ' + bulb.s)).then(function (list) {
        var sre = new RegExp('(^|[^A-Za-z0-9])' + bulb.s.replace('E', '[EЕ]').replace('.', '[.,]?') + '(?![0-9])', 'i');
        list = list.filter(function (x) {
          return /лампа|лампочк/i.test(x.n) && !/настільн|підлогов|торшер|світильник|бра\b/i.test(x.n) && sre.test(x.n) && /\d/.test(x.p);
        });
        function sc(x) { return (/2700|3000|2200/.test(x.n) ? 0 : 1) + (/\b1\s*шт/i.test(x.n) ? 0 : 1); }
        list.sort(function (a, b) { return sc(a) - sc(b) || parseInt(a.p.replace(/\D/g, ''), 10) - parseInt(b.p.replace(/\D/g, ''), 10); });
        if (!list.length) return null;
        var w = Math.round(parseFloat(String(bulb.w).replace(',', '.')));
        return section('Лампи до цього світильника',
          'Потрібно: ' + bulb.n + ' × ' + bulb.s + (w ? ', до ' + w + ' Вт кожна' : '') + '. Лампи купуються окремо.', list.slice(0, 4));
      }));
    }
    if (seriesUrl) {
      jobs.push(tiles(seriesUrl).then(function (list) {
        var tail = (title.match(/\s([А-ЯІЇЄҐ][а-яіїєґ']+)$/) || [])[1] || '';
        function key(n) { return n.replace(/\s[А-ЯІЇЄҐ][а-яіїєґ']+$/, '').toLowerCase(); }
        var ck = key(title), used = {};
        list = list.filter(function (x) { return x.id !== curId && (!seriesRe || seriesRe.test(x.n)) && key(x.n) !== ck; });
        list.sort(function (a, b) { return (tail && b.n.slice(-tail.length) === tail) - (tail && a.n.slice(-tail.length) === tail); });
        list = list.filter(function (x) { var k = key(x.n); if (used[k]) return false; used[k] = 1; return true; });
        if (!list.length) return null;
        return section('Інші товари серії ' + seriesName, 'Щоб усе було в одному стилі.', list.slice(0, 10));
      }));
    }
    Promise.all(jobs).then(function (secs) {
      secs.forEach(function (s) { if (s) box.appendChild(s); });
      if (!box.children.length) box.remove();
    });
  }

  /* ---------- doctorson, головна: каталог рівною сіткою, лічильник відгуків замість блогу ---------- */
  function initSonHome() {
    if (!/doctorson\.com\.ua$/.test(location.hostname) || !/^\/(uk|ru)?\/?$/.test(location.pathname)) return;
    if (!document.getElementById('npw-home-css')) {
      var st = document.createElement('style'); st.id = 'npw-home-css';
      st.textContent = '@media (min-width:1024px){' +
        '.categories .categories__list{display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px!important;margin-right:0!important}' +
        '.categories .categories__item,.categories .categories__item:nth-child(-n+4){width:auto!important;aspect-ratio:4/3!important;border-radius:12px}' +
        '.categories .categories__img,.categories .categories__img picture{position:absolute;inset:0;width:100%;height:100%;display:block}' +
        '.categories .categories__item img{width:100%!important;height:100%!important;object-fit:cover;object-position:center 65%;transform:scale(1.1);transform-origin:center 75%}' +
        '.categories .categories__item:hover img{transform:scale(1.16)}' +
        '.categories a[href*="aksessuary"] img{object-position:center bottom;transform:scale(1.3);transform-origin:center bottom}' +
        '.categories a[href*="aksessuary"]:hover img{transform:scale(1.36)}' +
        '.categories .categories__item:before{background:linear-gradient(180deg,rgba(10,10,10,0) 35%,rgba(10,10,10,.85) 100%)!important;opacity:1!important}' +
        '.categories .categories__title{left:20px;right:20px;bottom:18px;font-size:17px;letter-spacing:.02em}' +
        '.categories .categories__item:hover .categories__title{color:#C5B584}' +
        '.npw-cat-all{display:flex!important;flex-direction:column;justify-content:flex-end;padding:20px;background:#151515;border:1px solid #C5B584}' +
        '.npw-cat-all:before{display:none}' +
        '.npw-cat-all b{color:#C5B584;font-size:17px;font-weight:600;text-transform:uppercase;letter-spacing:.02em}' +
        '.npw-cat-all span{color:#aaa;font-size:14px;margin-top:6px}}' +
        'section.blog.block{display:none!important}' +
        '.npw-trust{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-top:1px solid #333;border-bottom:1px solid #333;margin:0 0 40px}' +
        '.npw-trust div{padding:26px 20px;border-left:1px solid #333}' +
        '.npw-trust div:first-child{border-left:0}' +
        '.npw-trust b{display:block;color:#C5B584;font-size:44px;line-height:1.05;font-weight:600}' +
        '.npw-trust span{display:block;color:#ddd;font-size:15px;margin-top:8px;line-height:1.35}' +
        '@media (max-width:767px){.npw-trust{grid-template-columns:1fr 1fr}.npw-trust div{padding:18px 12px}' +
        '.npw-trust div:nth-child(3){border-left:0}.npw-trust div:nth-child(n+3){border-top:1px solid #333}.npw-trust b{font-size:32px}.npw-trust span{font-size:13px}}';
      document.head.appendChild(st);
    }
    var list = document.querySelector('.categories .categories__list');
    if (list && window.innerWidth >= 1024 && !list.querySelector('.npw-cat-all') && list.children.length % 4 === 3) {
      var a = document.createElement('a');
      a.className = 'categories__item swiper-slide npw-cat-all'; a.href = '/uk/catalog';
      a.innerHTML = '<b>Весь каталог →</b><span>Матраци, подушки, топери, ліжка та аксесуари</span>';
      list.appendChild(a);
    }
    var leads = document.querySelector('section.leads .container');
    if (!leads || document.querySelector('.npw-trust')) return;
    fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/reviews.json?d=' + Math.floor(Date.now() / 86400000))
      .then(function (r) { return r.json(); }).then(function (d) {
        if (!d || !d.count) return;
        var n = d.count, m10 = n % 10, m100 = n % 100;
        var word = m10 === 1 && m100 !== 11 ? 'відгук' : (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'відгуки' : 'відгуків');
        var year = String(d.since || '').slice(-4);
        var t = document.createElement('div'); t.className = 'npw-trust';
        t.innerHTML = '<div><b>' + n + '</b><span>' + word + ' вдячних покупців' + (year ? ' з ' + year + ' року' : '') + '</span></div>' +
          '<div><b>★ ' + Number(d.avg || 5).toFixed(1).replace('.', ',') + '</b><span>середня оцінка з 5</span></div>' +
          '<div><b>0 ₴</b><span>доставка по всій Україні</span></div>' +
          '<div><b>до 6</b><span>платежів без переплат з monobank</span></div>';
        var head = leads.querySelector('.global__heading');
        if (head) head.after(t); else leads.prepend(t);
      }).catch(function () {});
  }

  /* ---------- doctorson: підпис розміру береться з назви варіанта ("160 см см" -> "160 x 190 см") ---------- */
  function initSonSizeLabels() {
    if (!/doctorson\.com\.ua$/.test(location.hostname)) return;
    [].forEach.call(document.querySelectorAll('.js_variaty_good_input[data-good_name]'), function (li) {
      var m = li.getAttribute('data-good_name').match(/(\d{2,3})\s*[×xх]\s*(\d{2,3})/);
      if (!m) return;
      var want = m[1] + ' x ' + m[2];
      var txt = li.textContent.replace(/\s+/g, ' ').trim();
      if (txt.replace(/\s/g, '').indexOf(m[1] + 'x' + m[2]) === -1) li.textContent = want + ' см';
    });
    var cur = document.querySelector('.js_good_variants_select .global__select-title, .js_good_variants_select .global__select-value');
    if (cur && /см\s+см/.test(cur.textContent)) {
      var a = document.querySelector('.js_variaty_good_input.active, .js_variaty_good_input.selected');
      if (a) cur.textContent = a.textContent;
    }
  }

  /* ---------- обидва сайти: «Ви нещодавно переглядали» (localStorage, до 12 товарів) ---------- */
  function initRecent() {
    if (window.__npwRecent) return;
    var son = /doctorson\.com\.ua$/.test(location.hostname);
    var KEY = 'npw_recent_' + (son ? 's' : 'd');
    var list = [];
    try { list = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { list = []; }
    var h1 = document.querySelector(son ? '.good-page__title' : 'h1.good-page-title');
    var priceEl = document.querySelector(son ? '.good-page__price' : '.good-page-info .good-page-price, .good-page-info .good-page-new-price');
    var og = document.querySelector('meta[property="og:image"]');
    var cur = null;
    function modelKey(n) { return n.toLowerCase().replace(/\s*\d{2,3}\s*[×xх]\s*\d{2,3}.*$/, '').replace(/\s+/g, ' ').trim(); }
    if (h1 && priceEl) {
      var nums = (priceEl.textContent.replace(/(\d)\s+(?=\d{3}\b)/g, '$1').match(/\d{3,}/g) || []).map(Number).filter(function (x) { return x >= 50; });
      if (nums.length) {
        var name = h1.textContent.replace(/\s+/g, ' ').trim();
        var img = og && !/\/storage\/logo\//.test(og.content) ? og.content : '';
        cur = { k: modelKey(name), n: name, u: location.origin + location.pathname, i: img,
          p: (/від|від|от/i.test(priceEl.textContent) ? 'від ' : '') + Math.min.apply(null, nums).toLocaleString('uk-UA') + (son ? ' грн' : ' ₴') };
        list = [cur].concat(list.filter(function (x) { return x.k !== cur.k; })).slice(0, 12);
        try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) {}
      }
    }
    var home = /^\/(uk|ru)?\/?$/.test(location.pathname);
    if (!cur && !home) return;
    var show = list.filter(function (x) { return !cur || x.k !== cur.k; }).slice(0, 10);
    var foot = document.querySelector('footer.footer');
    if (!show.length || !foot) return;
    window.__npwRecent = true;
    if (!document.getElementById('npw-recent-css')) {
      var st = document.createElement('style'); st.id = 'npw-recent-css';
      var dark = son;
      st.textContent = '.npw-rv{max-width:1240px;margin:0 auto 50px;padding:0 15px}' +
        '.npw-rv h2{font-size:' + (dark ? '34px;text-transform:uppercase;font-weight:600;color:#fff' : '24px;font-weight:600;color:#222') + ';margin:0 0 20px}' +
        (dark ? '.npw-rv h2 span{color:#C5B584}' : '') +
        '.npw-rv-row{display:flex;gap:14px;overflow-x:auto;padding-bottom:8px;scroll-snap-type:x mandatory}' +
        '.npw-rv-c{flex:0 0 180px;scroll-snap-align:start;text-decoration:none;border-radius:10px;overflow:hidden;display:flex;flex-direction:column;' +
        (dark ? 'background:#151515;border:1px solid #2a2a2a' : 'background:#fff;border:1px solid #eee') + '}' +
        '.npw-rv-c:hover{border-color:' + (dark ? '#C5B584' : '#222') + '}' +
        '.npw-rv-c img{width:100%!important;height:170px!important;max-height:none!important;object-fit:contain;background:#fff;display:block}' +
        '.npw-rv-c .npw-rv-i{width:100%;height:170px;background:#f4f4f4}' +
        '.npw-rv-c img,.npw-rv-c .npw-rv-i{flex-shrink:0}.npw-rv-c .npw-rv-n{display:block;flex-shrink:0;box-sizing:content-box;height:2.7em;overflow:hidden;font-size:14px;line-height:1.35;font-weight:500;padding:10px 12px 0;margin:0 0 6px;color:' + (dark ? '#eee' : '#222') + '}' +
        '.npw-rv-c .npw-rv-p{display:block;margin-top:auto;padding:0 12px 12px;font-size:16px;line-height:1.3;font-weight:600;color:' + (dark ? '#C5B584' : '#222') + '}' +
        '@media (max-width:767px){.npw-rv h2{font-size:' + (dark ? '24px' : '20px') + '}.npw-rv-c{flex-basis:150px}.npw-rv-c img,.npw-rv-c .npw-rv-i{height:140px!important}}';
      document.head.appendChild(st);
    }
    function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
    var box = document.createElement('section');
    box.className = 'npw-rv';
    box.innerHTML = '<h2>' + (son ? '<span>Ви</span> нещодавно переглядали' : 'Ви нещодавно переглядали') + '</h2><div class="npw-rv-row">' +
      show.map(function (x) {
        return '<a class="npw-rv-c" href="' + esc(x.u) + '">' + (x.i ? '<img loading="lazy" src="' + esc(x.i) + '" alt="">' : '<div class="npw-rv-i"></div>') +
          '<div class="npw-rv-n">' + esc(x.n) + '</div><div class="npw-rv-p">' + esc(x.p) + '</div></a>';
      }).join('') + '</div>';
    foot.parentNode.insertBefore(box, foot);
  }

  /* факти моделей і гарантія за брендом (docs/np/specs.json, будує make_specs.py) */
  var __npwSpecsP = null;
  function npwSpecs() {
    if (!__npwSpecsP) __npwSpecsP = fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/specs.json?h=' + Math.floor(Date.now() / 3600000))
      .then(function (r) { return r.json(); }).catch(function () { return { specs: {}, warranty: {} }; });
    return __npwSpecsP;
  }

  /* дата доставки: відправка в робочий день до 14:00, Нова пошта 1–2 дні; неділю пропускаємо.
   * Склади постачальників у свята не відвантажують (Ігор, 24.12.2026):
   * FDM і Silence — 31.12–4.01; EGLO — 25.12, 31.12, 1.01, 4–5.01. */
  var NPW_NOSHIP = {
    fdm: ['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'],
    silence: ['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'],
    eglo: ['2026-12-25', '2026-12-31', '2027-01-01', '2027-01-04', '2027-01-05']
  };
  /* актуальні вихідні складів — з np/noship.json (міняємо дати лише там; таблиця вище — запасна) */
  try { fetch(NPW_BASE + 'noship.json?h=' + Math.floor(Date.now() / 3600000)).then(function (r) { return r.json(); })
    .then(function (j) { if (j && typeof j === 'object') { delete j.note; NPW_NOSHIP = j; } }).catch(function () {}); } catch (e) {}
  function npwYmd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function npwDeliveryDate(brand) {
    var off = NPW_NOSHIP[String(brand || '').toLowerCase().replace(/[^a-z]/g, '')] || [];
    function bad(x) { return x.getDay() === 0 || x.getDay() === 6 || off.indexOf(npwYmd(x)) >= 0; }
    var d = new Date(), ship = new Date(d);
    if (bad(ship) || d.getHours() >= 14) {
      do { ship.setDate(ship.getDate() + 1); } while (bad(ship));
    }
    var arr = new Date(ship); arr.setDate(arr.getDate() + 2);
    if (arr.getDay() === 0) arr.setDate(arr.getDate() + 1);
    var days = ['неділі', 'понеділка', 'вівторка', 'середи', 'четверга', "п'ятниці", 'суботи'];
    var mon = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
    return 'до ' + days[arr.getDay()] + ', ' + arr.getDate() + ' ' + mon[arr.getMonth()];
  }

  /* ---------- doctorson, сторінка товару: «Чому Doctor Son» біля кнопки «Купити» + правки текстів ---------- */
  function initSonWhy() {
    if (!/doctorson\.com\.ua$/.test(location.hostname) || window.__npwWhy) return;
    var btns = document.querySelector('.good-page__buttons');
    if (!btns || !document.querySelector('.good-page__price')) return;
    window.__npwWhy = true;
    // doctorson працює лише онлайн: прибираємо «самовивіз»; виправляємо помилку в назві вкладки
    var tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = tw.nextNode())) {
      var t = n.nodeValue;
      if (/самовивіз|несучасної|Коєфіцієнт/i.test(t)) {
        n.nodeValue = t.replace(/,?\s*самовивіз\s*,?/gi, ',').replace(/^\s*,\s*|\s*,\s*$/g, ' ').replace(/,\s*,/g, ',')
          .replace(/несучасної/gi, 'несучої').replace(/Коєфіцієнт/g, 'Коефіцієнт');
      }
    }
    if (!document.getElementById('npw-why-css')) {
      var st = document.createElement('style'); st.id = 'npw-why-css';
      st.textContent = '.npw-why{margin:18px 0 6px;padding:16px 18px;border:1px solid #333;border-radius:12px;background:#111;color:#ddd;font-size:15px;line-height:1.4}' +
        '.npw-why-h{color:#C5B584;font-weight:600;font-size:13px;letter-spacing:.06em;text-transform:uppercase;margin-bottom:10px}' +
        '.npw-why ul{list-style:none;margin:0;padding:0;display:grid;gap:9px}' +
        '.npw-why li{display:flex;gap:10px;align-items:flex-start}' +
        '.npw-why li i{flex:0 0 22px;height:22px;border-radius:50%;background:#C5B584;color:#111;font-style:normal;font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center;margin-top:-1px}' +
        '.npw-why b{color:#fff;font-weight:600}.npw-why small{display:block;color:#999;font-size:13px;margin-top:2px}' +
        '.npw-why a{color:#C5B584;text-decoration:underline}';
      document.head.appendChild(st);
    }
    var brandEl = document.querySelector('.good-brand__title');
    var brand = brandEl ? brandEl.textContent.trim() : '';
    function yrs(k) { if (k && k.m) return k.m + ' місяців'; return k === 1 ? '1 рік' : (k < 5 ? k + ' роки' : k + ' років'); }
    npwSpecs().then(function (sp) {
      var w = null, b = brand.toLowerCase();
      Object.keys(sp.warranty || {}).forEach(function (k) { if (b.indexOf(k) !== -1) w = sp.warranty[k]; });
      // гарантія конкретної моделі з опису (EMM дає 18/36/60 міс. залежно від моделі — дані emm.ua)
      var dm = (document.body.textContent || '').match(/Гаранті[яї](?: виробника)?:?\s*(\d{1,3})\s*місяц/i);
      if (dm) { var mo = +dm[1]; w = mo % 12 === 0 ? mo / 12 : { m: mo }; }
      return fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/reviews.json?d=' + Math.floor(Date.now() / 86400000))
        .then(function (r) { return r.json(); }).catch(function () { return {}; })
        .then(function (rv) {
          var box = document.createElement('div'); box.className = 'npw-why';
          var li = [];
          li.push('<li><i>✓</i><span><b>Офіційний дилер' + (brand ? ' ' + brand : '') + '</b>' +
            (w ? '<small>Гарантія виробника ' + yrs(w) + '</small>' : '<small>Оригінальний товар від виробника</small>') + '</span></li>');
          li.push('<li class="npw-why-del"></li>');
          var rc = rv && rv.count, r10 = rc % 10, r100 = rc % 100;
          var rw = r10 === 1 && r100 !== 11 ? 'відгук' : (r10 >= 2 && r10 <= 4 && (r100 < 12 || r100 > 14) ? 'відгуки' : 'відгуків');
          if (rc) li.push('<li><i>★</i><span><b>' + rc + ' ' + rw + ', середня оцінка ' + Number(rv.avg || 5).toFixed(1).replace('.', ',') + '</b>' +
            '<small><a href="/uk/reviews">Читати відгуки покупців</a></small></span></li>');
          if (/матрац|топер/i.test(document.title)) li.push('<li class="npw-why-night"></li>');
          li.push('<li><i>₴</i><span><b>До 6 платежів без переплат</b><small>Покупка частинами monobank</small></span></li>');
          li.push('<li><i>?</i><span><b>Підберемо матрац під вашу вагу</b><small>Безкоштовна консультація в Telegram або за телефоном</small></span></li>');
          box.innerHTML = '<div class="npw-why-h">Чому купують у Doctor Son</div><ul>' + li.join('') + '</ul>';
          btns.after(box);
          // доставка: дата лише для товарів у наявності; під замовлення — чесний строк
          var hh = Math.floor(Date.now() / 3600000);
          Promise.all([
            fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/order_only.json?h=' + hh).then(function (r) { return r.json(); }).catch(function () { return {}; }),
            fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/stock.json?h=' + hh).then(function (r) { return r.json(); }).catch(function () { return {}; }),
            npwCmpData()
          ]).then(function (res) {
            var oo = (res[0] && res[0].s) || {}, stk = (res[1] && res[1].s) || {};
            var cd = res[2] || {}, sl = npwSlug(location.href), mk = (cd.m && cd.m[sl]) ? sl : (cd.u && cd.u[sl]);
            var brand = mk && cd.m[mk] ? cd.m[mk].b : ((document.querySelector('.good-page__title') || {}).textContent || '').match(/FDM|Silence|EGLO/i);
            if (brand && brand.length !== undefined && typeof brand !== 'string') brand = brand[0];
            function curId() {
              var i = [].filter.call(document.querySelectorAll('input[name="good_id"]'), function (x) { return !x.closest('.good, .npw-recs, .npw-rv'); })[0];
              return i && i.value;
            }
            function drawDel() {
              var d = box.querySelector('.npw-why-del'); if (!d) return;
              var id = curId();
              d.innerHTML = oo[id] && !stk[id]
                ? '<i>✓</i><span><b>Під замовлення — безкоштовна доставка ' + (oo[id] === 'samoa' ? 'близько 2 місяців' : 'до 1 місяця') + '</b><small>Привеземо напряму від виробника</small></span>'
                : '<i>✓</i><span><b>Безкоштовна доставка — отримаєте ' + npwDeliveryDate(brand) + '</b><small>Не встигли вчасно — даруємо 5% на наступну покупку</small></span>';
            }
            function drawNight() {   // «скільки коштує ніч сну»: навіть якщо за рік переїдете зі зйомної квартири
              var d = box.querySelector('.npw-why-night'); if (!d) return;
              var pe = document.querySelector('.good-page__price .good-page__price-new, .good-page__price-new') || document.querySelector('.good-page__price');
              var pr = parseSum(pe && pe.textContent); if (!pr) { d.style.display = 'none'; return; }
              var night = Math.round(pr / 365), hour = Math.max(1, Math.round(pr / 365 / 8));
              d.style.display = '';
              d.innerHTML = '<i>☾</i><span><b>≈ ' + night + ' ₴ за ніч — навіть якщо користуватись лише рік</b><small>Це ≈ ' + hour + ' ₴ за годину здорового сну. Знімаєте житло? Матрац переїде з вами в нову квартиру — а спите ви на ньому щоночі</small></span>';
            }
            drawNight();
            drawDel();
            document.addEventListener('click', function (ev) {
              if (ev.target.closest && ev.target.closest('.js_variaty_good_input')) { setTimeout(drawDel, 80); setTimeout(drawDel, 600); setTimeout(drawNight, 700); }
            });
          });
        });
    });
  }


  /* ---------- doctorson: «або від N ₴/міс» на картках товарів ---------- */
  function initSonMonthly() {
    if (!/doctorson\.com\.ua$/.test(location.hostname) || !monoOn()) return;
    if (!document.getElementById('npw-mo-css')) {
      var st = el('style'); st.id = 'npw-mo-css';
      st.textContent = '.good__price{flex-wrap:wrap}.npw-mo{flex:0 0 100%;width:100%;font-size:13px;line-height:1.3;color:#C5B584;margin-top:4px;white-space:nowrap}.npw-mo b{font-weight:600}';
      document.head.appendChild(st);
    }
    function run() {
      document.querySelectorAll('.good .good__price').forEach(function (pr) {
        var g = pr.closest('.good'); if (!g || g.closest('.npw-recs')) return;
        var act = pr.querySelector('.action, .new, ins');
        var p = parseSum((act || pr).textContent.replace(/або від[\s\S]*$/, ''));
        var mo = pr.querySelector('.npw-mo');
        if (!p || p < 3000) { if (mo) mo.remove(); return; }
        var t = 'або від <b>' + fmtUAH(p / 6) + ' ₴/міс</b>';
        if (!mo) { mo = el('div', 'npw-mo'); pr.appendChild(mo); }
        if (mo.innerHTML !== t) mo.innerHTML = t;
      });
    }
    run(); setTimeout(run, 1500); setTimeout(run, 4000); setTimeout(run, 8000);
  }

  /* ---------- Заявка (підбір / дизайнерам) → Telegram ---------- */
  function npwLead(kind, pre) {
    var deco = /doctordeco/.test(location.hostname);
    if (!document.getElementById('npw-lead-css')) {
      var st = el('style'); st.id = 'npw-lead-css';
      st.textContent = '.npw-ld{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:12px}' +
        '.npw-ld-b{position:relative;width:100%;max-width:440px;max-height:94vh;overflow:auto;background:#fff;color:#222;border-radius:14px;padding:24px 22px;font-size:15px;line-height:1.45;box-sizing:border-box}' +
        '.npw-ld-b h3{margin:0 30px 6px 0;font-size:20px;color:#1d1d1b}.npw-ld-b p{margin:0 0 14px;color:#555}' +
        '.npw-ld-b input,.npw-ld-b textarea{display:block;width:100%;box-sizing:border-box;margin:0 0 10px;padding:11px 12px;border:1px solid #ccc;border-radius:8px;font:inherit;font-size:16px;background:#fff;color:#222}' +
        '.npw-ld-b textarea{min-height:84px;resize:vertical}' +
        '.npw-ld-go{width:100%;padding:13px;border:0;border-radius:8px;background:#C5B584;color:#111;font:inherit;font-weight:700;font-size:16px;cursor:pointer}' +
        '.npw-ld-x{position:absolute;top:10px;right:12px;border:0;background:none;font-size:26px;line-height:1;cursor:pointer;color:#888}' +
        '.npw-ld-e{color:#c0392b;font-size:13px;margin:-4px 0 8px;display:none}.npw-ld-ok{text-align:center;padding:20px 0}';
      document.head.appendChild(st);
    }
    var designer = kind === 'designer', biz = kind === 'biz';
    if (biz) designer = false;
    var title = biz ? (deco ? 'Світло, меблі й декор для закладу' : 'Матраци для готелю чи бізнесу') : designer ? 'Дизайнерам і архітекторам' : (deco ? 'Безкоштовний підбір за вас' : 'Безкоштовний підбір матраца');
    var sub = biz ? (deco ? 'Ресторан, кафе, клуб, автосалон, готель чи офіс: розкажіть про об’єкт — підберемо освітлення, меблі й декор під ваш бюджет і розрахуємо ціну на весь проєкт.'
        : 'Готель, хостел, апартаменти чи пансіонат: напишіть кількість номерів і розміри ліжок — підберемо матраци під ваш бюджет і порахуємо ціну на всю партію.')
      : designer ? (deco && Date.now() < Date.UTC(2027, 1, 1) ? '7 000 товарів, 80% у наявності в Україні. До 31 січня — новорічний подарунок: перший світловий концепт із візуалізацією з меблями за 24 години безкоштовно. Залиште контакти — менеджер попросить план або фото кімнати клієнта.' : 'Спеціальні умови для дизайнерів і архітекторів. Залиште контакти — менеджер розповість деталі.')
      : (deco ? 'Розкажіть, що потрібно: кімната, площа, стиль, бюджет. Підберемо з наявності та під замовлення, розрахуємо освітлення. Фото чи план кімнати можна надіслати менеджеру в Telegram або Viber.'
        : 'Напишіть зріст, вагу, як спите і бюджет — підберемо 2–3 моделі.');
    var ph = biz ? (deco ? 'Назва закладу, місто, що потрібно (світло / меблі / декор), площа' : 'Назва об’єкта, місто, кількість і розміри матраців, бюджет на один')
      : designer ? 'Студія / портфоліо, місто' : (deco ? 'Що потрібно: наприклад, світло у вітальню 20 м², сучасний стиль, до 40 000 ₴' : 'Зріст, вага, розмір ліжка, бюджет');
    var m = el('div', 'npw-ld');
    m.innerHTML = '<div class="npw-ld-b"><button type="button" class="npw-ld-x" aria-label="Закрити">×</button><h3></h3><p></p>' +
      '<input name="n" placeholder="Ваше ім\'я" autocomplete="name"><input name="p" type="tel" placeholder="Телефон *" autocomplete="tel">' +
      '<div class="npw-ld-e">Вкажіть номер телефону</div><textarea name="t"></textarea>' +
      '<button type="button" class="npw-ld-go">Надіслати заявку</button></div>';
    m.querySelector('h3').textContent = title; m.querySelector('p').textContent = sub; m.querySelector('textarea').placeholder = ph;
    if (pre) m.querySelector('textarea').value = pre;
    function close() { m.remove(); if (/^#(pidbir|designer|biz-lead)$/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); }
    m.addEventListener('click', function (e) { if (e.target === m || e.target.closest('.npw-ld-x')) close(); });
    m.querySelector('.npw-ld-go').addEventListener('click', function () {
      var ph = m.querySelector('[name=p]').value.trim();
      if (ph.replace(/\D/g, '').length < 10) { m.querySelector('.npw-ld-e').style.display = 'block'; return; }
      var h1 = document.querySelector('h1');
      var o = { site: deco ? 'deco' : 'son', lead: biz ? 'бізнес / HoReCa' : designer ? 'дизайнер / архітектор' : 'безкоштовний підбір', name: m.querySelector('[name=n]').value.trim(), phone: ph,
        details: ['Запит: ' + m.querySelector('[name=t]').value.trim(), 'Сторінка: ' + (h1 ? h1.textContent.trim() + ' — ' : '') + location.href.split('#')[0]].join('\n'), items: [] };
      if (MONO_API) fetch(MONO_API + '/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o), keepalive: true }).catch(function () {});
      m.querySelector('.npw-ld-b').innerHTML = '<button type="button" class="npw-ld-x" aria-label="Закрити">×</button><div class="npw-ld-ok"><h3>Дякуємо!</h3><p>Менеджер зв\'яжеться з вами найближчим часом.</p></div>';
    });
    document.body.appendChild(m);
    setTimeout(function () { var i = m.querySelector('[name=n]'); if (i) i.focus(); }, 50);
  }
  function initLeads() {
    function hash() { if (location.hash === '#pidbir') npwLead('pidbir'); else if (location.hash === '#designer') npwLead('designer'); }
    window.addEventListener('hashchange', hash); hash();
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href$="#pidbir"], a[href$="#designer"], [data-npw-lead]');
      if (!a) return;
      e.preventDefault();
      npwLead(a.getAttribute('data-npw-lead') || (/designer$/.test(a.getAttribute('href') || '') ? 'designer' : 'pidbir'));
    }, true);
  }



  /* ---------- Для бізнесу (Ігор, 26.12.2026): Doctor Son — матраци для готелів (#biznes),
   * DoctorDeco — «Наші проєкти» в ресторанах і клубах Києва (#proekty). Сторінка — повноекранний шар,
   * посилання в підвалі та блок на головній. Заявка — тип 'biz' у npwLead (летить у Telegram). ---------- */
  var BIZ_SON = {
    h: 'Матраци для готелів, апартаментів і бізнесу',
    lead: 'Підберемо матраци на весь об’єкт — від економ до люкс — і порахуємо ціну на партію.',
    hero: { t: 'Матраци Lordflex’s обрали', x: 'Premier Palace 5* (Київ) · Grand Hotel (Львів) · Hotel Pierre 5* (Мілан) · Sofitel (Абіджан)', n: 'Doctor Son — офіційний дилер Lordflex’s в Україні' },
    pts: [
      ['57 років у готельному бізнесі', 'Lordflex’s з 1967 року має окремий Contract-підрозділ для готелів, курортів і яхт.'],
      ['100% Made in Italy', 'Усе виробництво — на власній фабриці в Серра-де-Конті, Італія.'],
      ['Вогнестійкі матеріали', 'Готельна лінія з сертифікатом Class 1 IM — те, що вимагають для готелів.'],
      ['На будь-який бюджет', 'Не лише преміум: Karibian Descanso (Іспанія), BRN, Silence, FDM, EMM (Україна) — підберемо під ціну номера.'],
      ['Нестандартні розміри', 'Під ваші ліжка, а не навпаки. Скажіть розміри — порахуємо.'],
      ['Офіційна гарантія', 'Від 1 до 10 років залежно від бренду, напряму від виробника.']
    ],
    own: { t: 'Наші проєкти', x: 'Готель «Надія» 4* (Харків) і заміський комплекс «Біла Хата» (Коропове) — матраци в номерах від Doctor Son', img: ['nadia2.jpg', 'nadia1.jpg', 'bilahata.jpg', 'bilahata2.jpg'] },
    cta: 'Отримати пропозицію для об’єкта'
  };
  var BIZ_DECO = {
    h: 'Наші проєкти: світло, меблі й декор для бізнесу',
    lead: 'Понад 20 об’єктів у Києві, Харкові, Львові та регіонах: готелі, ресторани, клуби, автосалони, театр, шоуруми, храми й виробництва. Освітлення, меблі та декор від одного постачальника.',
    items: [
      ['Надія 4*', 'готельно-ресторанний комплекс, Харків', 'Готель і ресторан', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/nadia1.jpg', 'меблі · освітлення'],
      ['Театр ляльок', 'Харківський державний академічний театр ляльок ім. В. А. Афанасьєва', '', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/teatr.jpg', 'освітлення'],
      ['Mercedes-Benz', 'автосалон «Соллі Плюс», Харків', 'Офіційний дилер Mercedes-Benz', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/mercedes.jpg', 'меблі'],
      ['Audi', 'Audi Центр Харків Схід', '', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/audi.jpg', 'освітлення'],
      ['Acura', 'автосалон, Харків', 'Зараз у цьому салоні — Mazda', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/mazda.jpg', 'освітлення'],
      ['Saxon', 'клуб-ресторан, Київ', 'Три поверхи в середньовічному стилі з вітражами', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/saxon.jpg', ''],
      ['Indigo', 'клуб, ресторан і караоке, Київ', 'Кілька залів на різних поверхах', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/indigo.jpg', ''],
      ['Forsage', 'нічний клуб, Київ', 'Один із найвідоміших клубів столиці', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/forsage.jpg', ''],
      ['Boho', 'паназійський ресторан і вокал-бар, Київ', '', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/boho.jpg', ''],
      ['Yosai', 'ресторан, Київ', 'instagram.com/yosai.kyiv', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/yosai.jpg', ''],
      ['Sithai', 'ресторан сучасної азійської кухні, Харків', 'Sithai Modern Asian Cuisine', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/sithai.jpg', ''],
      ['Традиція', 'ресторанний комплекс, Харків', '', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/tradytsiya.jpg', 'освітлення'],
      ['Jord', 'ресторан, Харків', '', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/jord.jpg', ''],
      ['Біла Хата', 'заміський комплекс, Коропове, Харківська область', '', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/bilahata.jpg', 'освітлення'],
      ['ADS', 'офіс-шоурум у Харкові та шоурум у Львові', '', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/ads.jpg', 'освітлення'],
      ['La\'Posud', 'бутик елітного посуду, Харків', 'Мультибрендовий бутик (Villeroy & Boch та інші)', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/laposud.jpg', 'освітлення'],
      ['Дім оптики', 'салон оптики, Київ', '', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/optyka.jpg', 'освітлення'],
      ['Ліцей № 132', 'навчальний заклад, Харків', 'Комунальний заклад «Харківський ліцей № 132 Харківської міської ради»', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/licey.jpg', 'освітлення'],
      ['Новожанівський м\'ясокомбінат', 'виробництво, Харківська область', '', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/myaso.jpg', 'освітлення'],
      ['Стовп та основа правди', 'церква, Мала Олександрівка, Київська область', '', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/tserkva.jpg', 'освітлення'],
      ['Дім молитви', 'Малинівка, Чернівецька область', '', '', 'освітлення'],
      ['RAPID', 'електрозаправний комплекс і ресторан 430 м², Гоща, Рівненська область', 'Фото — візуалізація проєкту (Volska Design)', 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/rapid.jpg', 'освітлення']
    ],
    what: 'меблі · декор · освітлення',
    cta: 'Хочу так само для свого закладу'
  };
  function bizCss() {
    if (document.getElementById('npw-biz-css')) return;
    var st = el('style'); st.id = 'npw-biz-css';
    st.textContent = '.npw-bz{position:fixed;inset:0;z-index:2147482990;background:#f6f3ec;overflow:auto;color:#1d1d1b;font-size:16px;line-height:1.5}' +
      '.npw-bz-in{max-width:1080px;margin:0 auto;padding:28px 18px 60px;box-sizing:border-box}' +
      '.npw-bz-x{position:fixed;top:12px;right:16px;width:42px;height:42px;border:0;border-radius:50%;background:#1d1d1b;color:#fff;font-size:26px;line-height:42px;cursor:pointer;z-index:1}' +
      '.npw-bz h1{font-size:clamp(26px,4vw,40px);line-height:1.15;margin:8px 0 10px;font-weight:700}.npw-bz-lead{font-size:18px;color:#555;margin:0 0 26px;max-width:720px}' +
      '.npw-bz-hero{background:#1d1d1b;color:#fff;border-radius:18px;padding:28px 24px;margin:0 0 26px}.npw-bz-hero b{display:block;color:#C5B584;font-size:15px;text-transform:uppercase;letter-spacing:.08em;margin-bottom:8px}' +
      '.npw-bz-hero div{font-size:clamp(18px,2.6vw,26px);font-weight:600;line-height:1.35}.npw-bz-hero i{display:block;font-style:normal;color:#C5B584;margin-top:14px;font-size:15px}' +
      '.npw-bz-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px;margin:0 0 28px}' +
      '.npw-bz-c{background:#fff;border-radius:14px;padding:18px;box-shadow:0 1px 3px rgba(0,0,0,.06)}.npw-bz-c h3{margin:0 0 6px;font-size:18px}.npw-bz-c p{margin:0;color:#555;font-size:15px}' +
      '.npw-bz-p{border-radius:16px;overflow:hidden;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.08)}.npw-bz-ph{height:190px;background:linear-gradient(135deg,#2b2a27,#5b4f3a);display:flex;align-items:flex-end;padding:16px;color:#fff;font-size:28px;font-weight:700;background-size:cover;background-position:center}' +
      '.npw-bz-pb{padding:14px 16px 18px}.npw-bz-pb small{display:block;color:#8a7a4f;font-weight:600;text-transform:uppercase;letter-spacing:.06em;font-size:12px;margin-bottom:4px}.npw-bz-pb p{margin:4px 0 0;color:#555;font-size:14px}' +
      '.npw-bz-go{display:inline-block;padding:15px 26px;border:0;border-radius:10px;background:#C5B584;color:#111;font:inherit;font-weight:700;font-size:17px;cursor:pointer}' +
      '.npw-bz-tel{margin-left:14px;color:#1d1d1b;font-weight:600;white-space:nowrap}' +
      '.npw-bz-strip{margin:30px 0;padding:22px;border-radius:16px;background:#1d1d1b;color:#fff;display:grid;grid-template-columns:1fr 1.1fr;gap:20px;align-items:center}' +
      '.npw-bz-k{display:block;color:#C5B584;font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin-bottom:8px}.npw-bz-t{font-size:18px;line-height:1.45}.npw-bz-t b{color:#C5B584}' +
      '.npw-bz-btns{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}.npw-bz-btns a,.npw-bz-btns button{font-family:inherit;font-weight:700;font-size:15px;line-height:1;padding:13px 18px;border-radius:9px;cursor:pointer;text-decoration:none;white-space:nowrap}' +
      '.npw-bz-a1{background:#C5B584;color:#111;border:0}.npw-bz-a2{background:transparent;color:#fff;border:1px solid #C5B584}' +
      '.npw-bz-im{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}.npw-bz-im img{width:100%;height:150px;object-fit:cover;border-radius:10px;cursor:pointer;display:block}' +
      '@media(max-width:760px){.npw-bz-strip{grid-template-columns:1fr}.npw-bz-im img{height:110px}.npw-bz-t{font-size:16px}}';
    document.head.appendChild(st);
  }
  var BIZ_IMG = 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/';
  var BIZ_GAL = {
    nadia1: ['nadia2', 'nadia0'], teatr: [], mercedes: ['mercedes2'], audi: [], mazda: [],
    saxon: ['saxon2'], indigo: ['indigo2'], forsage: ['forsage2'], boho: ['boho2'],
    yosai: ['yosai2', 'yosai3'], sithai: ['sithai2'], tradytsiya: ['tradytsiya2', 'tradytsiya3', 'tradytsiya4'], jord: ['jord3', 'jord2'], tserkva: ['tserkva2', 'tserkva3', 'tserkva4'], bilahata: ['bilahata2', 'bilahata3', 'bilahata4'], ads: ['ads2', 'ads3', 'ads4'], laposud: ['laposud2', 'laposud3'], optyka: ['optyka2', 'optyka3'], rapid: ['rapid2', 'rapid3', 'rapid4'], licey: ['licey2', 'licey3', 'licey4']
  };
  function bizGal(list, title) {
    var i = 0, o = el('div');
    o.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.92);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px';
    o.innerHTML = '<div style="color:#fff;font:600 16px system-ui;margin-bottom:10px"></div><img style="max-width:100%;max-height:78vh;border-radius:10px;object-fit:contain"><div style="margin-top:12px;display:flex;gap:10px"><button type="button">‹</button><button type="button">›</button><button type="button">✕</button></div>';
    o.querySelectorAll('button').forEach(function (b) { b.style.cssText = 'width:48px;height:48px;border-radius:50%;border:0;background:#fff;font-size:22px;cursor:pointer'; });
    var t = o.querySelector('div'), im = o.querySelector('img'), b = o.querySelectorAll('button');
    function show() { im.src = list[i]; im.alt = title; t.textContent = title + ' · ' + (i + 1) + '/' + list.length; }
    b[0].onclick = function () { i = (i + list.length - 1) % list.length; show(); };
    b[1].onclick = im.onclick = function () { i = (i + 1) % list.length; show(); };
    b[2].onclick = function () { o.remove(); };
    o.addEventListener('click', function (e) { if (e.target === o) o.remove(); });
    show(); document.body.appendChild(o);
  }
  function bizOpen() {
    var deco = /doctordeco/.test(location.hostname);
    if (document.querySelector('.npw-bz')) return;
    bizCss();
    var D = deco ? BIZ_DECO : BIZ_SON, h = '<button type="button" class="npw-bz-x" aria-label="Закрити">×</button><div class="npw-bz-in">';
    h += '<h1></h1><p class="npw-bz-lead"></p>';
    if (deco) {
      h += '<div class="npw-bz-g">' + D.items.map(function (x, i) {
        return '<div class="npw-bz-p"><div class="npw-bz-ph" data-i="' + i + '"></div><div class="npw-bz-pb"><small></small><b></b><p></p></div></div>'; }).join('') + '</div>';
    } else {
      h += '<div class="npw-bz-hero"><b></b><div></div><i></i></div><div class="npw-bz-hero npw-bz-own" style="background:#C5B584;color:#111"><b style="color:#111;opacity:.7"></b><div></div></div><div class="npw-bz-g">' + D.pts.map(function () { return '<div class="npw-bz-c"><h3></h3><p></p></div>'; }).join('') + '</div>';
    }
    h += '<button type="button" class="npw-bz-go"></button><a class="npw-bz-tel" href="tel:+380504033344">+38 (050) 403 33 44</a></div>';
    var m = el('div', 'npw-bz'); m.innerHTML = h;
    m.querySelector('h1').textContent = D.h; m.querySelector('.npw-bz-lead').textContent = D.lead; m.querySelector('.npw-bz-go').textContent = D.cta;
    if (deco) {
      m.querySelectorAll('.npw-bz-p').forEach(function (c, i) {
        var x = D.items[i];
        c.querySelector('.npw-bz-ph').textContent = x[0];
        if (x[3]) c.querySelector('.npw-bz-ph').style.backgroundImage = 'linear-gradient(transparent 50%,rgba(0,0,0,.6)),url(' + x[3] + ')';
        c.querySelector('small').textContent = x[1]; c.querySelector('b').textContent = 'Поставили: ' + (x[4] || D.what); c.querySelector('p').textContent = x[2];
        if (!x[2]) c.querySelector('p').remove();
        var g = x[3] && BIZ_GAL[x[3].split('/').pop().replace('.jpg', '')];
        if (g) {
          var ph = c.querySelector('.npw-bz-ph'); ph.style.cursor = 'zoom-in';
          var n = el('span'); n.textContent = '📷 ' + (g.length + 1); n.style.cssText = 'position:absolute;top:10px;right:10px;background:rgba(0,0,0,.55);color:#fff;font-size:13px;padding:3px 8px;border-radius:20px';
          ph.style.position = 'relative'; ph.appendChild(n);
          ph.addEventListener('click', function () { bizGal([x[3]].concat(g.map(function (f) { return BIZ_IMG + f + '.jpg'; })), x[0]); });
        }
      });
    } else {
      m.querySelector('.npw-bz-hero b').textContent = D.hero.t; m.querySelector('.npw-bz-hero div').textContent = D.hero.x; m.querySelector('.npw-bz-hero i').textContent = D.hero.n;
      m.querySelector('.npw-bz-own b').textContent = D.own.t; m.querySelector('.npw-bz-own div').textContent = D.own.x;
      var gal = el('div'); gal.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-top:16px';
      D.own.img.forEach(function (f) { var im = el('img'); im.src = 'https://ikurilo-arch.github.io/doctorson-feeds/np/projects/' + f; im.alt = 'Готель «Надія» 4*, Харків'; im.loading = 'lazy'; im.style.cssText = 'width:100%;height:190px;object-fit:cover;border-radius:10px;display:block'; gal.appendChild(im); });
      m.querySelector('.npw-bz-own').appendChild(gal);
      m.querySelectorAll('.npw-bz-c').forEach(function (c, i) { c.querySelector('h3').textContent = D.pts[i][0]; c.querySelector('p').textContent = D.pts[i][1]; });
    }
    function close() { m.remove(); document.documentElement.style.overflow = ''; if (/^#(biznes|proekty)$/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); }
    m.querySelector('.npw-bz-x').addEventListener('click', close);
    m.querySelector('.npw-bz-go').addEventListener('click', function () { npwLead('biz'); });
    document.addEventListener('keydown', function k(e) { if (e.key === 'Escape' && !document.querySelector('.npw-ld')) { close(); document.removeEventListener('keydown', k); } });
    document.documentElement.style.overflow = 'hidden';
    document.body.appendChild(m);
  }
  function initBiz() {
    var deco = /doctordeco/.test(location.hostname), son = /doctorson\.com\.ua$/.test(location.hostname);
    if (!deco && !son) return;
    var key = deco ? '#proekty' : '#biznes';
    function hash() { if (location.hash === key) bizOpen(); }
    window.addEventListener('hashchange', hash); hash();
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href$="' + key + '"]');
      if (!a) return;
      e.preventDefault(); bizOpen();
    }, true);
    // посилання в підвалі
    var host = document.querySelector(deco ? 'footer' : 'footer.footer');
    var ul = host && host.querySelector(deco ? '.footer-menu-content' : 'ul');
    if (ul && ul.firstElementChild && !ul.querySelector('.npw-bzl')) {
      var li = el(ul.firstElementChild.tagName.toLowerCase(), ul.firstElementChild.className);
      var a = el('a', ((ul.querySelector('a') || {}).className || '') + ' npw-bzl', deco ? 'Наші проєкти' : 'Для готелів і бізнесу');
      a.href = key; li.appendChild(a); ul.insertBefore(li, ul.firstElementChild);
    }
    // блок на головній — одразу після категорій (DoctorDeco) / після популярних товарів (Doctor Son), щоб його побачили
    if (/^\/(uk|ru)?\/?$/.test(location.pathname) && !document.querySelector('.npw-bz-strip')) {
      var anchor = document.querySelector(deco ? '.categories-block' : 'section.popular') || host;
      if (!anchor) return;
      bizCss();
      var sp = el('div', 'npw-bz-strip');
      var pics = deco ? ['nadia1', 'mercedes', 'boho', 'yosai'] : ['nadia2', 'bilahata'];
      sp.innerHTML = '<div class="npw-bz-st"><b class="npw-bz-k"></b><div class="npw-bz-t"></div><div class="npw-bz-btns"><a class="npw-bz-a1"></a><button type="button" class="npw-bz-a2"></button></div></div><div class="npw-bz-im">' +
        pics.map(function (f) { return '<img loading="lazy" alt="" src="' + BIZ_IMG + f + '.jpg">'; }).join('') + '</div>';
      sp.querySelector('.npw-bz-k').textContent = deco ? 'Для ресторанів, готелів і офісів' : 'Для готелів і апартаментів';
      sp.querySelector('.npw-bz-t').innerHTML = deco ? 'Понад 20 об’єктів під ключ: <b>готель «Надія» 4*, театр ляльок, Mercedes-Benz, Audi</b>, ресторани й клуби Києва та Харкова. Світло, меблі й декор від одного постачальника.' : 'Наші матраци — у номерах готелю <b>«Надія» 4*</b> і комплексу <b>«Біла Хата»</b>. Підберемо на весь об’єкт і порахуємо ціну на партію.';
      var sa = sp.querySelector('.npw-bz-a1'); sa.href = key; sa.textContent = deco ? 'Дивитися проєкти' : 'Для готелів і бізнесу';
      var sb = sp.querySelector('.npw-bz-a2'); sb.textContent = 'Отримати пропозицію';
      sb.addEventListener('click', function () { npwLead('biz'); });
      sp.querySelectorAll('.npw-bz-im img').forEach(function (im) { im.addEventListener('click', bizOpen); });
      var wrap = el('div'); wrap.style.cssText = 'max-width:1200px;margin:0 auto;padding:0 15px;box-sizing:border-box';
      wrap.appendChild(sp);
      if (anchor === host) anchor.parentNode.insertBefore(wrap, anchor); else anchor.parentNode.insertBefore(wrap, anchor.nextSibling);
    }
  }

  /* ---------- doctorson: FAQ на головній — конкретні ціни, без Харкова; назва фільтра «Цінова категорія» (Ігор, 25.12.2026) ---------- */
  function initSonFaq() {
    if (!/doctorson\.com\.ua$/.test(location.hostname)) return;
    var ru = /^\/ru(\/|$)/.test(location.pathname);
    var A = ru ? [
      [/Сколько стоит/i, 'Цена зависит от размера, типа (пружинный или беспружинный) и бренда. Ориентир для размера 160×200:<br>• до 15 000 грн — EMM, FDM;<br>• 15 000–25 000 грн — Silence, JBM, EMM, FDM;<br>• 25 000–50 000 грн — BRN, Silence, Karibian Descanso;<br>• от 50 000 грн — Lordflex’s и Karibian Descanso ручной работы.<br>Односпальные 80–90 см примерно вдвое дешевле. Можно оплатить частями до 6 платежей (monobank).'],
      [/Как правильно (вы|по)брать/i, 'Главное — вес и поза сна. До 60 кг подойдёт мягкий или средний матрас, 60–90 кг — средний, больше 90 кг — жёсткий или с усиленным блоком пружин. Если спите на боку — мягче, на спине или животе — жёстче. Проверить модель по весу можно в <a href="/ru/tablica-nesuschey-sposobonosti">таблице нагрузки</a>. Или <a href="#pidbir">оставьте телефон</a> — консультант бесплатно подберёт матрас из наличия, звоните +38 (050) 403 33 44.'],
      [/Какой лучший/i, 'Универсального нет: лучший — тот, что подходит вашему весу и позе сна. Если болит спина — обычно выбирают средне-жёсткие модели на независимых пружинах. Самая долгая гарантия — Lordflex’s (10 лет), Karibian Descanso (3 года), Silence, FDM, BRN и JBM (2 года).']
    ] : [
      [/Скільки коштує/i, 'Ціна залежить від розміру, типу (пружинний чи безпружинний) і бренду. Орієнтир для розміру 160×200:<br>• до 15 000 грн — EMM, FDM;<br>• 15 000–25 000 грн — Silence, JBM, EMM, FDM;<br>• 25 000–50 000 грн — BRN, Silence, Karibian Descanso;<br>• від 50 000 грн — Lordflex’s і Karibian Descanso ручної роботи.<br>Односпальні 80–90 см приблизно вдвічі дешевші. Можна оплатити частинами до 6 платежів (monobank).'],
      [/Як правильно (ви|по)брати/i, 'Головне — вага та поза сну. До 60 кг підійде м’який або середній матрац, 60–90 кг — середній, понад 90 кг — жорсткий або з посиленим блоком пружин. Якщо спите на боці — м’якший, на спині чи животі — жорсткіший. Перевірити модель за вагою можна в <a href="/uk/tablica-nesuschey-sposobonosti">таблиці навантаження</a>. Або <a href="#pidbir">залиште телефон</a> — консультант безкоштовно підбере матрац із наявності, телефонуйте +38 (050) 403 33 44.'],
      [/Який найкращий/i, 'Універсального немає: найкращий — той, що підходить вашій вазі та позі сну. Якщо болить спина — зазвичай обирають середньо-жорсткі моделі на незалежних пружинах. Найдовша гарантія — Lordflex’s (10 років), Karibian Descanso (3 роки), Silence, FDM, BRN і JBM (2 роки).']
    ];
    document.querySelectorAll('.js_faq__item').forEach(function (it) {
      var q = it.querySelector('.js_faq__question'), a = it.querySelector('.js_faq__answer');
      if (!q || !a) return;
      A.forEach(function (x) { if (x[0].test(q.textContent)) { a.innerHTML = x[1]; a.querySelectorAll('a').forEach(function (l) { l.style.cssText = 'color:#C5B584;text-decoration:underline'; }); } });
    });
    if (!ru) {
      var fixLbl = function () {
        document.querySelectorAll('button, span, div, p, label').forEach(function (e) {
          if (e.children.length < 2) e.childNodes.forEach(function (n) {
            if (n.nodeType === 3 && /Ценовая категория|Недорогие|Дорогие|Средние/.test(n.nodeValue))
              n.nodeValue = n.nodeValue.replace(/Ценовая категория/g, 'Цінова категорія').replace(/Недорогие/g, 'Недорогі').replace(/Средние/g, 'Середні').replace(/(^|[^А-Яа-яІіЇї])Дорогие/g, '$1Дорогі');
          });
        });
      };
      fixLbl();
      var mo = new MutationObserver(function (m) { if (m.some(function (r) { return r.addedNodes.length; }) && document.querySelector('.js_filters__title')) fixLbl(); });
      mo.observe(document.body, { childList: true, subtree: true });
      setTimeout(function () { mo.disconnect(); }, 20000);
    }
  }


  /* ---------- doctorson: сторінки каталогу, де лише товари з ціною 0 (їх ховаємо), прибираємо з пагінації (Ігор, 25.12.2026) ---------- */
  function initSonEmptyPages() {
    if (!/doctorson\.com\.ua$/.test(location.hostname)) return;
    var pg = document.querySelector('.global__pagi');
    if (!pg) return;
    function zeroOnly(doc) {
      var ps = doc.querySelectorAll('.good .good__price');
      if (!ps.length) return true;
      return [].every.call(ps, function (p) { return /^\s*(від\s*)?0\s*грн/i.test(p.textContent.replace(/\s+/g, ' ')); });
    }
    function prevHref() { var a = pg.querySelector('.global__pagi-btn_prev a'); return a && a.href; }
    // поточна сторінка порожня — на попередню
    if (/[?&]page=\d/.test(location.search) && zeroOnly(document)) { var ph = prevHref(); if (ph) { location.replace(ph); return; } }
    // перевіряємо останні сторінки з кінця, прибираємо порожні
    var items = [].slice.call(pg.querySelectorAll('.global__pagi-item'));
    (function check(i) {
      if (i < 1) return;
      var it = items[i], a = it.querySelector('a');
      if (!a) return; // поточна сторінка — вже перевірена
      fetch(a.href, { credentials: 'same-origin' }).then(function (r) { return r.text(); }).then(function (h) {
        var d = new DOMParser().parseFromString(h, 'text/html');
        if (!zeroOnly(d)) return;
        it.remove();
        var nx = pg.querySelector('.global__pagi-btn_next');
        var last = pg.querySelector('.global__pagi-item:last-of-type');
        if (nx && last && last.classList.contains('active')) nx.classList.add('disabled');
        if (pg.querySelectorAll('.global__pagi-item').length < 2) pg.style.display = 'none';
        check(i - 1);
      }).catch(function () {});
    })(items.length - 1);
  }

  /* ---------- Підвал: «Юридична адреса» (продаж лише онлайн, шоурумів немає), посилання для дизайнерів ---------- */
  function initFooterLegal() {
    document.querySelectorAll('p').forEach(function (p) {
      var t = p.textContent;
      if (/Глибочицька/.test(t) && !p.querySelector('.npw-legal')) {
        var s = el('span', 'npw-legal', 'Юридична адреса (продаж лише онлайн): ');
        s.style.cssText = 'display:block;opacity:.7;font-size:.85em';
        p.insertBefore(s, p.firstChild);
      } else if (/Харків.*Клочківська/.test(t)) p.style.display = 'none';
    });
    var deco = /doctordeco/.test(location.hostname);
    var host = document.querySelector(deco ? 'footer' : 'footer.footer');
    if (host && !host.querySelector('.npw-dz')) {
      var ul = host.querySelector(deco ? '.footer-menu-content' : 'ul');
      if (ul && ul.firstElementChild) {
        var li = el(ul.firstElementChild.tagName.toLowerCase(), ul.firstElementChild.className);
        var a = el('a', (ul.querySelector('a') || {}).className || '', 'Дизайнерам і архітекторам');
        a.href = '#designer'; a.classList.add('npw-dz');
        li.appendChild(a); ul.appendChild(li);
      }
    }
  }

  /* ---------- DoctorDeco, сторінка товару: «Чому Doctor Deco» + безкоштовний підбір ---------- */

  /* ---------- DoctorDeco: текст «Про нас» на головній ----------
   * Старий текст (наполовину російською, загальні фрази) в адмінці не редагується — замінюємо тут. */

  /* DoctorDeco: блок «Годинники» на головній — новий текст */

  /* Виправлення текстів сайту (російські слова, неправдиві умови) — поки не виправлено в адмінці */
  /* обидва сайти: заголовки всередині опису товару (h2/h3 з адмінки) — звичайного розміру, а не як банер */
  function initDescHeadings() {
    if (document.querySelector('style.npw-desch')) return;
    var st = document.createElement('style'); st.className = 'npw-desch';
    st.textContent = '.good-page__desc .admin-text h1,.good-page__desc .admin-text h2,.good-page-desc .admin-text h2,.admin-text.js_faq__answer h2{font-size:22px!important;line-height:1.3!important;margin:18px 0 8px!important;text-transform:none!important;letter-spacing:0!important;font-weight:700!important}' +
      '.good-page__desc .admin-text h3,.good-page__desc .admin-text h4,.good-page-desc .admin-text h3,.admin-text.js_faq__answer h3{font-size:18px!important;line-height:1.35!important;margin:14px 0 6px!important;text-transform:none!important;letter-spacing:0!important;font-weight:700!important}';
    document.head.appendChild(st);
  }

  function initTextFixes() {
    var deco = /doctordeco/.test(location.hostname), ua = /^\/uk(\/|$)/.test(location.pathname);
    if (!ua) return;
    var REP = deco ? {
      'Люстры': 'Люстри', 'Споты': 'Споти', 'Точечні ліхтарики': 'Точкові світильники', 'Світильник стельовий': 'Стельові світильники',
      'Доступные цвета': 'Доступні кольори', 'Комплекты столов': 'Комплекти столів',
      'Оплата в шоурумі карткою та готівкою': 'Оплата частинами monobank — до 6 платежів'
    } : {
      'Гарантію на товар до 18 місяців.': 'Гарантію від виробника до 10 років.'
    };
    var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null), n, list = [];
    while ((n = w.nextNode())) list.push(n);
    list.forEach(function (t) {
      var v = t.nodeValue, k = v.trim();
      if (REP[k]) t.nodeValue = v.replace(k, REP[k]);
      else if (deco && /^Комплекты столов/.test(k)) t.nodeValue = v.replace('Комплекты столов', 'Комплекти столів');
    });
    if (!deco) [].forEach.call(document.querySelectorAll('li'), function (li) {
      if (/^\s*Оплата в магазині:/.test(li.textContent)) {
        li.innerHTML = '<span style="color:#c5b584"><strong>Оплата частинами monobank:</strong></span> до 6 платежів без переплат — оформлюється прямо під час замовлення на сайті.';
      }
    });
  }


  /* DoctorDeco: банери слайдера на головній — те, що є в наявності, і безкоштовний підбір */
  function initDecoSlider() {
    if (!/doctordeco\.com\.ua$/.test(location.hostname) || !document.querySelector('.main-slider')) return;
    var ua = !/^\/ru(\/|$)/.test(location.pathname), L = ua ? '/uk' : '/ru', IMG = 'https://ikurilo-arch.github.io/doctorson-feeds/np/banners/';
    var OC = npwOccasion(ua);
    var S = {
      'SUPERNOVA CHANDELIER': { img: 'eglo', href: L + '/eglo',
        t: ua ? 'Світло EGLO зі складу в Києві' : 'Свет EGLO со склада в Киеве',
        d: ua ? 'Люстри, бра, стельові та вуличні світильники австрійського бренду EGLO — сотні моделей у наявності, відправимо одразу.' : 'Люстры, бра, потолочные и уличные светильники австрийского бренда EGLO — сотни моделей в наличии, отправим сразу.',
        b: ua ? 'Обрати світильник' : 'Выбрать светильник' },
      'DIAMOND EMERALD SIDEBOARD': { img: 'gift', href: '#podarunok',   // слайд №2 — підбір подарунка (Ігор, 28.12.2026)
        t: OC ? (ua ? 'Подарунок до ' : 'Подарок к ') + OC.gen + '?' : (ua ? 'Не знаєте, що подарувати?' : 'Не знаете, что подарить?'),
        d: (OC ? (OC.days <= 3 ? (ua ? 'До свята ' + (OC.days ? OC.days + ' дн.' : 'сьогодні') + ' — подаруйте сертифікат: приходить одразу, отримувач обере сам. ' : 'До праздника ' + (OC.days ? OC.days + ' дн.' : 'сегодня') + ' — подарите сертификат: приходит сразу, получатель выберет сам. ')
              : (ua ? 'До свята ' + OC.days + ' дн. — встигнемо доставити. ' : 'До праздника ' + OC.days + ' дн. — успеем доставить. ')) : '') +
           (ua ? 'Оберіть, кому і на яку суму, — покажемо світильники, годинники й декор з наявності.' : 'Выберите, кому и на какую сумму, — покажем светильники, часы и декор из наличия.'),
        b: ua ? 'Підібрати подарунок' : 'Подобрать подарок' },
      'Fortuny': { img: 'calc', href: '#calc',
        t: ua ? 'Безкоштовний розрахунок освітлення' : 'Бесплатный расчёт освещения',
        d: ua ? 'Надішліть план або фото кімнати — підберемо світильники й порахуємо, скільки світла потрібно. У Києві та Харкові безкоштовно приїдемо на об’єкт.' : 'Пришлите план или фото комнаты — подберём светильники и рассчитаем, сколько нужно света. В Киеве и Харькове бесплатно приедем на объект.',
        b: ua ? 'Замовити розрахунок' : 'Заказать расчёт' }
    };
    function apply() {
      [].forEach.call(document.querySelectorAll('.main-slider-item'), function (it) {
        var h = it.querySelector('.main-slider-title'); if (!h) return;
        var tx = h.textContent.trim();
        var c = S[h.getAttribute('data-npw-k') || tx] || Object.keys(S).map(function (k) { return S[k]; }).filter(function (x) { return x.t === tx; })[0]; if (!c) return;
        h.setAttribute('data-npw-k', Object.keys(S).filter(function (k) { return S[k] === c; })[0]);
        if (h.textContent !== c.t) h.textContent = c.t;
        var d = it.querySelector('.main-slider-text'); if (d && d.textContent.trim() !== c.d.trim()) d.innerHTML = '<p>' + c.d + '</p>';
        [].forEach.call(it.querySelectorAll('a.slider-btn, a.slider-img-link'), function (a) {
          a.href = c.href; a.target = '_self'; if (a.classList.contains('slider-btn')) a.textContent = c.b;
          a.setAttribute('aria-label', c.t);
          if (c.href === '#podarunok') a.onclick = function (e) { e.preventDefault(); npwGiftQuiz(); };
          if (c.href === '#calc') a.onclick = function (e) { e.preventDefault(); if (window.npwLightQuiz) window.npwLightQuiz(); else if (window.npwChatOpen) window.npwChatOpen(ua ? 'Хочу безкоштовний розрахунок освітлення' : 'Хочу бесплатный расчёт освещения'); };
        });
        var src = it.querySelector('picture source'), img = it.querySelector('picture img');
        if (src && src.getAttribute('srcset') !== IMG + c.img + '-d.webp') src.srcset = IMG + c.img + '-d.webp';
        if (img && img.getAttribute('src') !== IMG + c.img + '-m.webp') { img.src = IMG + c.img + '-m.webp'; img.alt = c.t; img.removeAttribute('srcset'); }
      });
    }
    apply(); setTimeout(apply, 1500); setTimeout(apply, 4000);
  }


  /* DoctorDeco: типографіка за фірмовим стилем Doctor (брендбук 2024): Onest Regular/Medium/SemiBold,
   * заголовки великими літерами, золото #C5B584, чорний #00050D, світло-сірий #E9EBE8 */
  function initDecoType() {
    if (!/doctordeco\.com\.ua$/.test(location.hostname) || document.getElementById('npw-deco-type')) return;
    var l = document.createElement('link'); l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600&display=swap';
    document.head.appendChild(l);
    var st = document.createElement('style'); st.id = 'npw-deco-type';
    var F = 'font-family:Onest,Arial,sans-serif!important;';
    st.textContent =
      '.main-slider-title,.choice-of-beds-name,.choice-of-beds-name-mob,.about-us-name{' + F + 'font-weight:600!important;text-transform:uppercase;letter-spacing:-.5px;line-height:1.02!important;color:#00050D!important}' +
      '.main-slider-title{font-size:66px!important;margin-bottom:24px!important}.choice-of-beds-name{font-size:58px!important}' +
      '.main-slider-text,.main-slider-text *,.choice-of-beds-text,.choice-of-beds-text *,.about-us-text,.about-us-text *{' + F + 'font-weight:400!important;font-size:19px!important;line-height:1.6!important;color:#2b2e33!important}' +
      '.about-us-text b,.about-us-text strong{font-weight:600!important;color:#00050D!important}.main-slider-text{max-width:580px}' +
      '.slider-btn,.choice-of-beds-link,.about-us-btn a{' + F + 'font-weight:500!important;text-transform:uppercase;letter-spacing:2px;font-size:15px!important;' +
        'background:#00050D!important;color:#E9EBE8!important;border:1px solid #00050D!important;border-radius:0!important;padding:19px 46px!important;transition:background .2s,color .2s,border-color .2s}' +
      '.slider-btn:hover,.choice-of-beds-link:hover,.about-us-btn a:hover{background:#C5B584!important;border-color:#C5B584!important;color:#00050D!important}' +
      '.about-us-btn{border:0!important;background:none!important}' +
      '.main-slider-title:before,.choice-of-beds-name:before{content:"DOCTOR DECO";display:block;' + F + 'font-weight:500!important;font-size:14px;line-height:1;letter-spacing:6px;color:#C5B584;margin-bottom:22px}' +
      '@media(max-width:639px){.main-slider-info{padding-bottom:34px!important}.main-slider-title{font-size:36px!important;margin-bottom:14px!important;color:#fff!important}.main-slider-text,.main-slider-text *{color:#E9EBE8!important;font-size:16px!important;line-height:1.5!important}.main-slider-title:before{margin-bottom:14px!important}' +
        '.slider-btn{padding:15px 32px!important;font-size:14px!important;background:#C5B584!important;color:#00050D!important;border-color:#C5B584!important}.choice-of-beds-name,.choice-of-beds-name-mob{font-size:36px!important}}' +
      /* увесь сайт: шрифт Onest, крупніші заголовки товарів і меню */
      'body,body :not(svg):not(path):not(i):not([class*="icon"]){font-family:Onest,Arial,sans-serif!important}' +
      'h1,.brands-page-title,.category-page-title{font-weight:600!important;color:#00050D!important;letter-spacing:-.4px}' +
      '.good-page-title{font-weight:600!important;font-size:42px!important;line-height:1.1!important;letter-spacing:-.4px;color:#00050D!important}' +
      '.good-page-price,.good-page-price *{font-weight:600!important;color:#00050D!important}' +
      '.header-nav-menu-link{font-size:17px!important;font-weight:500!important}' +
      '.good-tile-name{font-size:16px!important;font-weight:500!important;line-height:1.3!important;height:auto!important;max-height:none!important;display:-webkit-box!important;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden!important}' +
      '.good-tile-name *{font-size:inherit!important;line-height:inherit!important}' +
      '@media(max-width:639px){.good-tile-name{font-size:14px!important}}' +
      '@media(max-width:991px){.good-page-info>.good-page-title-price .good_status{display:flex!important;align-items:center;gap:6px;margin:8px 0 4px;flex-basis:100%}}' +
      '@media(max-width:639px){.good-page-title{font-size:24px!important;line-height:1.15!important}.mobile-price-fixed .good-page-title{font-size:16px!important;line-height:1.25!important}}';
    document.head.appendChild(st);
  }

  /* DoctorDeco: «Лампи до цього світильника» — лампочки в наявності з тим самим цоколем (docs/np/bulbs.json) */
  function initDecoBulbs() {
    if (!/doctordeco\.com\.ua$/.test(location.hostname) || document.querySelector('.npw-bulbs')) return;
    var h1 = document.querySelector('.good-page-info h1.good-page-title') || document.querySelector('h1.good-page-title');
    if (!h1) return;
    var title = h1.textContent.replace(/Е/g, 'E');
    if (/лампа|лампочк/i.test(title) && !/настільн|підлогов/i.test(title)) return;
    var chars = (document.querySelector('[data-alias="goods-characteristics"]') || {}).textContent || '';
    var txt = (title + ' ' + chars).replace(/Е/g, 'E');
    var m = txt.match(/\b(E27|E14|GU10|GU5[.,]3|G9|G4|R7S)\b/i);
    if (!m) return;
    var sock = m[1].toUpperCase().replace(',', '.');
    var cnt = (title.match(/\b[A-Z]{1,3}\/(\d{1,2})\b/) || chars.match(/Кількість\s+ламп\D{0,20}(\d{1,2})/i) || [])[1];
    cnt = parseInt(cnt, 10) || 0;
    var btns = [].filter.call(document.querySelectorAll('.good-page-btn-wrap'), function (w) { return !w.closest('.mobile-price-fixed'); })[0];
    if (!btns) return;
    fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/bulbs.json?h=' + Math.floor(Date.now() / 3600000)).then(function (r) { return r.json(); }).then(function (j) {
      var list = (j.items || []).filter(function (r) { return r[0] === sock; });
      if (!list.length || document.querySelector('.npw-bulbs')) return;
      // різні за світлом: спершу тепле 2700–3000K, потім решта; не більше 4
      list.sort(function (a, b) { var w = function (r) { return /2700|3000|2200/.test(r[1]) ? 0 : 1; }; return w(a) - w(b) || (a[3] || a[2]) - (b[3] || b[2]); });
      list = list.slice(0, 4);
      var css = el('style');
      css.textContent = '.npw-bulbs{margin:22px 0 6px;padding:16px 18px;border:1px solid #E9EBE8;background:#fff}' +
        '.npw-bulbs h3{margin:0 0 4px;font:600 17px/1.3 Onest,Arial,sans-serif;color:#00050D}.npw-bulbs p{margin:0 0 12px;font-size:14px;color:#555}' +
        '.npw-bl{display:flex;align-items:center;gap:12px;padding:8px 0;border-top:1px solid #f0f0ee;color:#1a1a1a!important;text-decoration:none!important}' +
        '.npw-bl img{width:52px;height:52px;object-fit:contain;flex:none;background:#fafafa}.npw-bl span{flex:1;font-size:14px;line-height:1.3}' +
        '.npw-bl b{flex:none;font-size:15px;white-space:nowrap}.npw-bl s{display:block;font-size:12px;color:#999;font-weight:400}';
      document.head.appendChild(css);
      var box = el('div', 'npw-bulbs');
      box.appendChild(el('h3', '', 'Лампи до цього світильника'));
      var inK = /Лампи у комплекті\s*:?\s*Так/i.test(chars), outK = /Купуються окремо|не входять/i.test(chars + ' ' + ((document.querySelector('.good-page') || {}).textContent || ''));
      box.appendChild(el('p', '', 'Цоколь ' + sock + (cnt > 1 ? ' · потрібно ' + cnt + ' лампи' : '') + '. ' + (inK ? 'Лампи є в комплекті. Запасні чи з іншим відтінком світла — ці є в наявності.' : outK ? 'Лампи в комплект не входять — ці є в наявності, додайте до замовлення.' : 'Потрібні лампи? Ці є в наявності, додайте до замовлення.')));
      list.forEach(function (r) {
        var a = el('a', 'npw-bl'); a.href = r[5]; a.target = '_blank'; a.rel = 'noopener';
        var im = el('img'); im.src = r[6]; im.alt = ''; im.loading = 'lazy'; im.onerror = function () { im.style.visibility = 'hidden'; };
        a.appendChild(im);
        a.appendChild(el('span', '', r[1].replace(/\(нов\.арт[^)]*\)\s*/i, '').replace(/\s*-\s*аналог\s+\d+/i, '').replace(/\s*1\s*шт\.?/i, '').replace(/^Світлодіодна лампа\s*(LED\s*)?/i, 'LED-лампа ').replace(/\s{2,}/g, ' ').trim()));
        var pr = el('b', '', fmtUAH(r[3] || r[2]) + ' грн');
        if (r[3]) pr.appendChild(el('s', '', fmtUAH(r[2]) + ' грн'));
        a.appendChild(pr); box.appendChild(a);
      });
      btns.after(box);
    }).catch(function () {});
  }

  /* DoctorDeco: у сітці товарів — наявність (docs/np/stock.json) і акційна ціна на телефоні (тема ховає .my-price) */
  function initDecoTileStock() {
    if (!/doctordeco\.com\.ua$/.test(location.hostname) || window.__npwTileStock) return;
    window.__npwTileStock = true;
    var css = el('style');
    css.textContent = '.mobile-price .my-price{display:flex!important;flex-wrap:nowrap;align-items:baseline;gap:6px;white-space:nowrap}' +
      '.mobile-price .my-price .action-price{font-size:17px!important}.mobile-price .my-price .price{font-size:12px!important}' +
      '@media(max-width:767px){.js__good_tile_item .star-goods{display:none!important}}' +
      '.my-price .action-price{display:block!important}.my-price .price{text-decoration:line-through;color:#9a9a9a!important;font-size:13px!important}' +
      '.npw-ts{display:flex;align-items:center;gap:6px;margin:6px 0 2px;font-size:13px;line-height:1.3;font-weight:500}' +
      '.npw-ts i{width:7px;height:7px;border-radius:50%;flex:none}.npw-ts.in{color:#2E9E5B}.npw-ts.in i{background:#2E9E5B}' +
      '.npw-ts.few{color:#C0392B}.npw-ts.few i{background:#C0392B}.npw-ts.oo{color:#8a8a8a}.npw-ts.oo i{background:#c9c9c9}';
    document.head.appendChild(css);
    fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/stock.json?h=' + Math.floor(Date.now() / 3600000)).then(function (r) { return r.json(); }).then(function (j) {
      var map = j.d || {};
      function run() {
        [].forEach.call(document.querySelectorAll('.js__good_tile_item[data-id]:not([data-npwts])'), function (t) {
          t.setAttribute('data-npwts', '1');
          var host = t.querySelector('.brand-block') || t.querySelector('.good-price-name');
          if (!host) return;
          var n = map[t.getAttribute('data-id')], d;
          if (n) {
            var few = typeof n === 'number' && n <= 3;
            d = el('div', 'npw-ts ' + (few ? 'few' : 'in')); d.appendChild(el('i'));
            d.appendChild(document.createTextNode(few ? 'Залишилось ' + n + ' шт.' : 'В наявності'));
          } else {
            d = el('div', 'npw-ts oo'); d.appendChild(el('i')); d.appendChild(document.createTextNode('Під замовлення'));
          }
          host.after(d);
        });
        /* «Під замовлення» — у кінець сторінки списку (товари в наявності першими) */
        var boxes = [];
        [].forEach.call(document.querySelectorAll('.js__goods_list .js__good_tile'), function (c) { if (boxes.indexOf(c.parentNode) < 0) boxes.push(c.parentNode); });
        boxes.forEach(function (L) {
          var ch = [].filter.call(L.children, function (c) { return c.classList.contains('js__good_tile'); }), key = function (c) { var t = c.querySelector('.js__good_tile_item[data-id]'); return t && map[t.getAttribute('data-id')] ? 0 : 1; };
          var ks = ch.map(key), sorted = true;
          for (var i = 1; i < ks.length; i++) if (ks[i] < ks[i - 1]) { sorted = false; break; }
          if (!sorted) ch.filter(function (c, i) { return ks[i]; }).forEach(function (c) { L.appendChild(c); });
        });
      }
      run(); setInterval(run, 2000);
    }).catch(function () {});
  }

  function initDecoClocks() {
    if (!/doctordeco\.com\.ua$/.test(location.hostname)) return;
    var ua = /^\/uk(\/|$)/.test(location.pathname);
    var T = ua ? ['Дизайнерські годинники Nomon з Іспанії',
      'Настінні годинники ручної роботи з дерева, латуні, мармуру та сталі — головний акцент вітальні чи кабінету.',
      'Ми офіційний дилер Nomon: лише оригінал, частина моделей у наявності, решту привеземо під замовлення. Оплата частинами monobank.',
      'Дивитися годинники']
      : ['Дизайнерские часы Nomon из Испании',
      'Настенные часы ручной работы из дерева, латуни, мрамора и стали — главный акцент гостиной или кабинета.',
      'Мы официальный дилер Nomon: только оригинал, часть моделей в наличии, остальные привезём под заказ. Оплата частями monobank.',
      'Смотреть часы'];
    [].forEach.call(document.querySelectorAll('.choice-of-beds-name,.choice-of-beds-name-mob'), function (e) { e.textContent = T[0]; });
    var t = document.querySelector('.choice-of-beds-text');
    if (t) t.innerHTML = '<p>' + T[1] + '</p><p>' + T[2] + '</p>';
    var b = document.querySelector('.choice-of-beds-link'); if (b) b.textContent = T[3];
  }

  function initDecoAbout() {
    if (!/doctordeco\.com\.ua$/.test(location.hostname)) return;
    var box = document.querySelector('.about-us-text');
    if (!box || box.getAttribute('data-npw')) return;
    var ua = /^\/uk(\/|$)/.test(location.pathname);
    var P = ua ? [
      '<b>DoctorDeco</b> — інтернет-магазин світла, меблів і декору для дому. Ми офіційний дилер усіх брендів на сайті: Ideal Lux, EGLO, Schuller, Celesti, Nicolas, Actona, Nomon, Linie Design, Laskasas, Domkapa та інших.',
      '<b>Понад 10 000 товарів у наявності</b> в Україні. Те, чого немає на складі, привеземо під замовлення напряму від виробника.',
      '<b>Безкоштовно</b> підберемо світильники, меблі й декор під ваш інтер’єр і зробимо розрахунок освітлення за планом або фото приміщення. У Києві та Харкові безкоштовно приїдемо на об’єкт, в інші міста — за домовленістю. Монтаж і збирання — за окрему плату.',
      'На сторінці товару натисніть <b>«Приміряти у себе»</b>: завантажте фото кімнати й побачите світильник чи меблі у своєму інтер’єрі ще до покупки.',
      '<b>Оплата частинами</b> від monobank — до 6 платежів. Доставка по всій Україні. Для дизайнерів і архітекторів — спеціальні умови співпраці.',
      'Працюємо онлайн: чат на сайті відповідає цілодобово, телефон <a href="tel:+380504033344">+38 (050) 403 33 44</a>.'
    ] : [
      '<b>DoctorDeco</b> — интернет-магазин света, мебели и декора для дома. Мы официальный дилер всех брендов на сайте: Ideal Lux, EGLO, Schuller, Celesti, Nicolas, Actona, Nomon, Linie Design, Laskasas, Domkapa и других.',
      '<b>Более 10 000 товаров в наличии</b> в Украине. То, чего нет на складе, привезём под заказ напрямую от производителя.',
      '<b>Бесплатно</b> подберём светильники, мебель и декор под ваш интерьер и сделаем расчёт освещения по плану или фото помещения. В Киеве и Харькове бесплатно приедем на объект, в другие города — по договорённости. Монтаж и сборка — за отдельную плату.',
      'На странице товара нажмите <b>«Примерить у себя»</b>: загрузите фото комнаты и увидите светильник или мебель в своём интерьере ещё до покупки.',
      '<b>Оплата частями</b> от monobank — до 6 платежей. Доставка по всей Украине. Для дизайнеров и архитекторов — специальные условия сотрудничества.',
      'Работаем онлайн: чат на сайте отвечает круглосуточно, телефон <a href="tel:+380504033344">+38 (050) 403 33 44</a>.'
    ];
    box.innerHTML = P.map(function (t) { return '<p>' + t + '</p>'; }).join('');
    box.setAttribute('data-npw', '1');
  }

  function initDecoWhy() {
    if (!/doctordeco/.test(location.hostname) || document.querySelector('.npw-dwhy')) return;
    var btns = [].filter.call(document.querySelectorAll('.good-page-btn-wrap'), function (w) { return !w.closest('.mobile-price-fixed'); })[0];
    if (!btns || !document.querySelector('h1.good-page-title')) return;
    if (!document.getElementById('npw-dwhy-css')) {
      var st = el('style'); st.id = 'npw-dwhy-css';
      st.textContent = '.npw-dwhy{margin:18px 0 8px;padding:16px 18px;border:1px solid #e3dccd;border-radius:12px;background:#faf7f1;color:#333;font-size:15px;line-height:1.4;clear:both}' +
        '.npw-dwhy-h{color:#9C8C5C;font-weight:700;font-size:13px;letter-spacing:.06em;text-transform:uppercase;margin-bottom:10px}' +
        '.npw-dwhy ul{list-style:none;margin:0;padding:0;display:grid;gap:9px}.npw-dwhy li{display:flex;gap:10px;align-items:flex-start;margin:0}' +
        '.npw-dwhy li i{flex:0 0 22px;height:22px;border-radius:50%;background:#C5B584;color:#111;font-style:normal;font-weight:700;font-size:12px;display:flex;align-items:center;justify-content:center;margin-top:-1px}' +
        '.npw-dwhy b{color:#1d1d1b;font-weight:600}.npw-dwhy small{display:block;color:#777;font-size:13px;margin-top:2px}' +
        '.npw-dwhy-go{margin-top:14px;width:100%;padding:12px;border:1px solid #1d1d1b;border-radius:8px;background:#1d1d1b;color:#fff;font:inherit;font-weight:600;cursor:pointer}' +
        '@media (hover:hover){.npw-dwhy-go:hover{background:#C5B584;border-color:#C5B584;color:#111}}';
      document.head.appendChild(st);
    }
    var brand = '';
    document.querySelectorAll('.goods-characteristics-item').forEach(function (r) {
      var t = r.querySelector('.goods-characteristics-title'), v = r.querySelector('.goods-characteristics-name');
      if (!brand && t && v && /Бренд/.test(t.textContent)) brand = v.textContent.trim();
    });
    var light = /Світло/.test((document.querySelector('.breadcrumbs, .breadcrumb, [class*="bread"]') || {}).textContent || '');
    var li = [];
    li.push('<li><i>✓</i><span><b>Офіційний дилер' + (brand && brand.length < 40 ? ' ' + brand : '') + '</b><small>Оригінал із гарантією виробника</small></span></li>');
    li.push('<li><i>★</i><span><b>Підберемо за вас — безкоштовно</b><small>З наявності (понад 10 000 товарів) та під замовлення</small></span></li>');
    if (light) li.push('<li><i>☀</i><span><b>Безкоштовний розрахунок освітлення</b><small>За планом або фото кімнати · <a href="#svitlo" style="color:#9C8C5C">підібрати світло за 30 секунд</a></small></span></li>');
    li.push('<li><i>⌂</i><span><b>Безкоштовний виїзд на об\'єкт</b><small>Київ і Харків, інші міста — за домовленістю. Монтаж і збирання під ключ</small></span></li>');
    li.push('<li class="npw-dwhy-del"></li>');
    li.push('<li class="npw-dwhy-ret" style="display:none"></li>');
    if (monoOn()) li.push('<li><i>₴</i><span><b>До 6 платежів без переплат</b><small>Покупка частинами monobank</small></span></li>');
    var box = el('div', 'npw-dwhy');
    box.innerHTML = '<div class="npw-dwhy-h">Чому Doctor Deco</div><ul>' + li.join('') + '</ul>' +
      '<button type="button" class="npw-dwhy-go" data-npw-lead="pidbir">Отримати безкоштовний підбір</button>';
    btns.after(box);   // не в нижній закріпленій панелі телефона (.mobile-price-fixed)
    /* доставка: у наявності — дата «отримаєте до …» (як на doctorson), під замовлення — чесний строк */
    function drawDel() {
      var d = box.querySelector('.npw-dwhy-del'); if (!d) return;
      var st = document.querySelector('.good-page .good_status, .good_status');
      var b = brand.toLowerCase();
      // бренди лише під замовлення (Samoa — фабрика в Італії): сайт може писати «Є в наявності», показуємо правду
      var orderOnly = /samoa|laskasas|domkapa/.test(b);
      var inStock = !orderOnly && (!st || /status_available/.test(st.className));
      if (orderOnly) [].forEach.call(document.querySelectorAll('.good-page-info .good_status.status_available'), function (x) {
        [].forEach.call(x.childNodes, function (c) { if (c.nodeType === 3 && c.nodeValue.trim()) c.nodeValue = 'Під замовлення'; });
        x.style.color = '#E0A44A';
      });
      var term = /laskasas|domkapa/.test(b) ? 'орієнтовно 2,5–3 місяці' : /samoa/.test(b) ? 'близько 2 місяців' : /schuller/.test(b) ? 'до 1,5 місяця'
        : /eglo|nomon|ideal/.test(b) ? 'до 1 місяця' : 'строк назве менеджер';
      d.innerHTML = inStock
        ? '<i>✓</i><span><b>Безкоштовна доставка — отримаєте ' + npwDeliveryDate(brand) + '</b><small>Товар на складі в Україні. Не встигли вчасно — даруємо 5% на наступну покупку</small></span>'
        : '<i>✓</i><span><b>Під замовлення — безкоштовна доставка, ' + term + '</b><small>Привеземо напряму від виробника</small></span>';
      var rt = box.querySelector('.npw-dwhy-ret');   // гарантія повернення — для товарів зі складу
      if (rt) {
        rt.style.display = inStock ? '' : 'none';
        rt.innerHTML = '<i>✓</i><span><b>14 днів на повернення — доставку назад оплачуємо ми</b><small>Не освітило, не вписалося чи не сподобалось — обміняємо або повернемо гроші</small></span>';
      }
    }
    drawDel();
    document.addEventListener('click', function (ev) {
      if (ev.target.closest && ev.target.closest('.js_variaty_good_input, [class*="variat"]')) { setTimeout(drawDel, 120); setTimeout(drawDel, 700); }
    });
  }


  function initDecoCartTrust() {
    if (!/doctordeco/.test(location.hostname) || !/\/cart\/?$/.test(location.pathname) || document.querySelector('.npw-cart-trust')) return;
    var h = [].filter.call(document.querySelectorAll('h1,h2,h3,div,span'), function (e) { return e.children.length === 0 && /^Ваше замовлення$|^Ваш заказ$/.test(e.textContent.trim()); })[0];
    if (!h) return;
    var n = el('div', 'npw-cart-trust');
    n.setAttribute('style', 'margin:10px 0 14px;padding:12px 14px;border:1px solid #e3dccd;border-radius:10px;background:#faf7f1;font-size:14px;line-height:1.45;color:#333');
    n.innerHTML = '✓ <b>Безкоштовна доставка</b> по всій Україні<br>✓ <b>14 днів на повернення</b> товарів зі складу — доставку назад оплачуємо ми' + (monoOn() ? '<br>✓ Можна частинами — до 6 платежів без переплат' : '');
    h.parentNode.insertBefore(n, h.nextSibling);
  }

  /* ---------- обидва сайти: «Працюємо під час відключень і тривог» (факти підтвердив Ігор 29.12) ---------- */
  function initBlackout() {
    var son = /doctorson\.com\.ua$/.test(location.hostname), deco = /doctordeco/.test(location.hostname);
    if ((!son && !deco) || document.querySelector('.npw-bo')) return;
    var cart = son ? /\/catalog\/(cart|order)\/?$/.test(location.pathname) : /\/(cart|order|checkout)\/?$/.test(location.pathname);
    var host = null, before = null;
    if (cart) {
      before = [].filter.call(document.querySelectorAll('a, button'), function (x) { return /оформити замовлення|оформить заказ|підтвердити (замовлення|заказ)/i.test(x.textContent); })[0];
      if (before && before.closest('a')) before = before.closest('a');
      host = before && before.parentNode;
    } else if (son) {
      var b = document.querySelector('.good-page__buttons');
      if (b && document.querySelector('.good-page__price')) { host = b.parentNode; before = b.nextSibling; }
    } else {
      var w = [].filter.call(document.querySelectorAll('.good-page-btn-wrap'), function (x) { return !x.closest('.mobile-price-fixed'); })[0];
      if (w && document.querySelector('h1.good-page-title')) { host = w.parentNode; before = w.nextSibling; }
    }
    if (!host) return;
    var n = el('div', 'npw-bo');
    n.setAttribute('style', 'margin:10px 0;padding:10px 12px;border-radius:10px;font-size:13.5px;line-height:1.45;clear:both;' +
      (son ? 'border:1px solid #333;background:#111;color:#ddd' : 'border:1px solid #e3dccd;background:#faf7f1;color:#333'));
    n.innerHTML = '⚡ <b>Працюємо і під час відключень світла та тривог</b><br>' +
      'Замовлення приймаємо цілодобово, телефон і месенджери на зв\'язку, відправляємо Новою поштою щодня. ' +
      'Якщо доставка затримається — попередимо заздалегідь.';
    host.insertBefore(n, before || null);
  }

  /* ---------- DoctorDeco: оформлення — працюємо лише онлайн (без самовивозу), Нова пошта за замовчуванням, українські написи ---------- */
  function initDecoCheckout() {
    if (!/doctordeco/.test(location.hostname)) return;
    var ua = !/^\/ru(\/|$)/.test(location.pathname);
    if (ua && !window.__npwDecoUa) {
      window.__npwDecoUa = true;
      var REP = { 'Товар добавлен в корзину': 'Товар додано в кошик', 'Продолжить': 'Продовжити покупки', 'Оформить заказ': 'Оформити замовлення', 'Підтвердити заказ': 'Підтвердити замовлення' };
      var fix = function (root) {
        var w = document.createTreeWalker(root || document.body, NodeFilter.SHOW_TEXT, null), n;
        while ((n = w.nextNode())) { var k = n.nodeValue.trim(); if (REP[k]) n.nodeValue = n.nodeValue.replace(k, REP[k]); }
      };
      fix();
      new MutationObserver(function (ms) { ms.forEach(function (m) { [].forEach.call(m.addedNodes, function (x) { if (x.nodeType === 1) fix(x); }); }); })
        .observe(document.body, { childList: true, subtree: true });
    }
    var pick = document.getElementById('pickup'), np = document.getElementById('new_post');
    if (!pick || !np || pick.__npw) return;
    pick.__npw = true;
    /* обробники теми вішаються пізніше за нас — перемикаємо після повного завантаження */
    function go(tries) {
      var box = document.getElementById('delivery_2');
      if (pick.checked) { var lab = document.querySelector('label[for="new_post"]'); if (lab) lab.click(); }
      if (np.checked && box && getComputedStyle(box).display !== 'none') {
        var row = pick.closest('.form-radio-wrap'); if (row) row.style.display = 'none';
      } else if (tries > 0) setTimeout(function () { go(tries - 1); }, 700);
    }
    if (document.readyState === 'complete') setTimeout(function () { go(8); }, 300);
    else window.addEventListener('load', function () { setTimeout(function () { go(8); }, 300); });
  }

  /* ---------- doctorson, телефон: закріплена смуга «ціна + Купити» внизу картки товару (ціна й кнопка були лише після 2 екранів) ---------- */
  function initSonStickyBuy() {
    if (!/doctorson\.com\.ua$/.test(location.hostname) || document.querySelector('.npw-sb')) return;
    var priceEl = document.querySelector('.good-page__price'), buy = document.querySelector('.good-page__buttons .js_buy-good');
    if (!priceEl || !buy) return;
    var st = el('style');
    st.textContent = '.npw-sb{display:none}@media(max-width:767px){.npw-sb{position:fixed;left:0;right:0;bottom:0;z-index:9990;display:flex;align-items:center;gap:12px;' +
      'padding:10px 14px calc(10px + env(safe-area-inset-bottom));background:#0b0b0b;border-top:1px solid #C5B584;transform:translateY(110%);transition:transform .25s}' +
      '.npw-sb.on{transform:none}.npw-sb-p{flex:1;min-width:0;color:#fff;font-size:20px;font-weight:600;line-height:1.1;white-space:nowrap}' +
      '.npw-sb-p s{display:block;color:#888;font-size:13px;font-weight:400}' +
      '.npw-sb-b{flex:0 0 auto;padding:13px 26px;border:0;border-radius:10px;background:#C5B584;color:#111;font:inherit;font-weight:700;font-size:16px;letter-spacing:.04em;text-transform:uppercase}' +
      'body.npw-sb-up #ds-telegram-button{bottom:84px!important}body.npw-sb-up .npwc-b{bottom:146px!important}body.npw-sb-up .npwc-p{bottom:204px!important}}';
    document.head.appendChild(st);
    var bar = el('div', 'npw-sb'), pr = el('div', 'npw-sb-p'), bt = el('button', 'npw-sb-b', 'Купити');
    bt.type = 'button'; bar.appendChild(pr); bar.appendChild(bt); document.body.appendChild(bar);
    function fmt() {
      var a = priceEl.querySelector('.action'), o = priceEl.querySelector('.old');
      var now = (a ? a.textContent : priceEl.textContent).replace(/[^\d]/g, ''), old = o ? o.textContent.replace(/[^\d]/g, '') : '';
      if (!now) { pr.textContent = ''; return; }
      var f = function (x) { return (+x).toLocaleString('uk-UA') + ' ₴'; };
      pr.innerHTML = (old && old !== now ? '<s>' + f(old) + '</s>' : '') + f(now);
    }
    fmt();
    new MutationObserver(fmt).observe(priceEl, { childList: true, subtree: true, characterData: true });
    bt.addEventListener('click', function () { buy.click(); });
    var seen = false;
    function upd() {
      var r = buy.getBoundingClientRect(), on = !seen && !(r.top < innerHeight && r.bottom > 0) && !!pr.textContent;
      bar.classList.toggle('on', on); document.body.classList.toggle('npw-sb-up', on && innerWidth <= 767);
    }
    /* смугу ховаємо, коли видно справжню кнопку */
    if ('IntersectionObserver' in window) new IntersectionObserver(function () { upd(); }).observe(buy);
    addEventListener('scroll', upd, { passive: true }); addEventListener('resize', upd);
    upd();
  }

  /* ---------- DoctorDeco: смуга вгорі «Не обирайте з 6 000 самі — підберемо за вас» (Ігор, 30.12) → форма підбору (Telegram) ---------- */
  function bindTb(bar) {
    bar.querySelector('.npw-tb-go').addEventListener('click', function () {
      npwLead('pidbir');
      if (typeof gtag === 'function') try { gtag('event', 'npw_topbar_click'); } catch (e) {}
    });
    bar.querySelector('.npw-tb-x').addEventListener('click', function () { bar.remove(); try { sessionStorage.setItem('npw_tb_x', '1'); } catch (e) {} });
  }
  function initDecoTopBar() {
    if (!/doctordeco/.test(location.hostname)) return;
    var pre = document.querySelector('.npw-tb[data-edge]');   // смуга вже в HTML (site-edge) — лише «оживляємо»
    var closed = false; try { closed = !!sessionStorage.getItem('npw_tb_x'); } catch (e) {}
    if (pre && (closed || /\/(cart|order|checkout)\/?$/.test(location.pathname))) { pre.remove(); return; }
    if (pre) { bindTb(pre); return; }
    if (document.querySelector('.npw-tb') || /\/(cart|order|checkout)\/?$/.test(location.pathname) || closed) return;
    var st = el('style');
    st.textContent = '.npw-tb{display:flex;align-items:center;justify-content:center;gap:14px;padding:9px 40px 9px 14px;background:#C5B584;color:#111;font-size:14px;line-height:1.35;position:relative;text-align:center}' +
      '.npw-tb b{font-weight:700}.npw-tb-go{flex:0 0 auto;padding:7px 16px;border:0;border-radius:20px;background:#1d1d1b;color:#fff;font:inherit;font-weight:600;font-size:13px;cursor:pointer;white-space:nowrap}' +
      '.npw-tb-x{position:absolute;right:8px;top:50%;transform:translateY(-50%);border:0;background:none;font-size:22px;line-height:1;color:#111;cursor:pointer;padding:4px 8px}' +
      '.npw-tb-s{display:none}@media(max-width:767px){.npw-tb{font-size:13px;gap:10px;padding:8px 34px 8px 10px;text-align:left}.npw-tb-l{display:none}.npw-tb-s{display:inline}}';
    document.head.appendChild(st);
    var bar = el('div', 'npw-tb');
    bar.innerHTML = '<span><span class="npw-tb-l"><b>Не обирайте з 6 000 світильників самі.</b> Розкажіть про кімнату й бюджет — підберемо світло за вас безкоштовно, з наявності та під замовлення.</span>' +
      '<span class="npw-tb-s"><b>Підберемо світло за вас</b> — безкоштовно</span></span>' +
      '<button type="button" class="npw-tb-go">Залишити заявку</button><button type="button" class="npw-tb-x" aria-label="Закрити">×</button>';
    bindTb(bar);
    var hd = document.querySelector('header.header');
    /* комп’ютер — над шапкою (всередині неї); телефон — одразу під шапкою: там іконки шапки позиціоновані від її верху */
    if (hd && innerWidth > 767) hd.insertBefore(bar, hd.firstChild);
    else if (document.querySelector('.main-wrap')) { var mw = document.querySelector('.main-wrap'); mw.insertBefore(bar, mw.firstChild); }
    else document.body.insertBefore(bar, document.body.firstChild);
  }

  /* ---------- обидва сайти, «Про компанію»: місія і 5 цінностей (затвердив Ігор 30.12.2026) ---------- */
  function initValues() {
    var son = /doctorson\.com\.ua$/.test(location.hostname), deco = /doctordeco\.com\.ua$/.test(location.hostname);
    if (!(son && /\/o-kompanii\/?$/.test(location.pathname)) && !(deco && /\/about_us\/?$/.test(location.pathname))) return;
    if (document.querySelector('.npw-val')) return;
    var ua = !/^\/ru(\/|$)/.test(location.pathname);
    var h1 = document.querySelector('h1'); if (!h1) return;
    var anchor = (deco && document.querySelector('.about-us-text')) || h1.parentElement;
    // Doctor Son: старий текст «лише Lordflex» → про всі бренди (Ігор, 30.12.2026)
    var at = son && h1.parentElement.querySelector('.admin-text');
    if (at && !at.getAttribute('data-npw')) {
      at.innerHTML = (ua ? [
        '<b>Doctor Son</b> — інтернет-магазин ортопедичних матраців, топерів, подушок і наматрацників. Ми офіційний дилер брендів Lordflex’s (Італія), Dorelan (Італія), Karibian Descanso (Іспанія), EMM, FDM, Silence, BRN та JBM.',
        'Не продаємо підробок і «сірих» товарів: на кожен матрац діє гарантія виробника — від 1 до 10 років залежно від бренду.',
        'Безкоштовно допоможемо підібрати матрац під вашу вагу, звички сну й бюджет — у чаті на сайті, в Telegram або за телефоном <a href="tel:+380504033344">+38 (050) 403 33 44</a>.',
        'Безкоштовна доставка по Україні, оплата частинами monobank — до 6 платежів без переплат.'
      ] : [
        '<b>Doctor Son</b> — интернет-магазин ортопедических матрасов, топперов, подушек и наматрасников. Мы официальный дилер брендов Lordflex’s (Италия), Dorelan (Италия), Karibian Descanso (Испания), EMM, FDM, Silence, BRN и JBM.',
        'Не продаём подделок и «серых» товаров: на каждый матрас действует гарантия производителя — от 1 до 10 лет в зависимости от бренда.',
        'Бесплатно поможем подобрать матрас под ваш вес, привычки сна и бюджет — в чате на сайте, в Telegram или по телефону <a href="tel:+380504033344">+38 (050) 403 33 44</a>.',
        'Бесплатная доставка по Украине, оплата частями monobank — до 6 платежей без переплат.'
      ]).map(function (t) { return '<p>' + t + '</p>'; }).join('');
      at.setAttribute('data-npw', '1');
    }
    var M = son
      ? (ua ? ['Що ми робимо', 'Підбираємо матрац під тіло людини, яка хоче висипатися, але не хоче розбиратися в пінах, пружинах і жорсткості. Мета — кожен ранок без болю в спині, без помилки з вибором і без переплати.']
            : ['Что мы делаем', 'Подбираем матрас под тело человека, который хочет высыпаться, но не хочет разбираться в пенах, пружинах и жёсткости. Цель — каждое утро без боли в спине, без ошибки с выбором и без переплаты.'])
      : (ua ? ['Що ми робимо', 'Беремо на себе вибір світла, меблів і декору для тих, у кого немає часу гортати тисячі однакових моделей. Мета — дім чи заклад виглядає так, як задумано, а ви заощаджуєте час і гроші.']
            : ['Что мы делаем', 'Берём на себя выбор света, мебели и декора для тех, у кого нет времени листать тысячи одинаковых моделей. Цель — дом или заведение выглядит так, как задумано, а вы экономите время и деньги.']);
    var V = ua ? [
      ['Чесність', 'Пишемо «в наявності» лише про те, що є на складі, а відгуки показуємо тільки справжні. Чого немає — чесно пишемо «під замовлення» і називаємо строк.'],
      ['Робимо роботу за вас', son ? 'Безкоштовно підберемо матрац під вашу вагу, звички сну й бюджет — вам не треба розбиратися самому.' : 'Безкоштовно підберемо світло, меблі й декор і розрахуємо освітлення за планом або фото кімнати.'],
      ['Слово = дата', 'Називаємо конкретну дату доставки. Не встигли вчасно — даруємо 5% на наступну покупку.'],
      ['Тільки офіційно', son ? 'Ми офіційний дилер: гарантія виробника від 1 до 10 років залежно від бренду. Жодних підробок і «сірих» товарів.' : 'Ми офіційний дилер брендів на сайті: оригінальні товари з гарантією виробника. Жодних підробок і «сірих» товарів.'],
      ['Завжди на зв’язку', 'Працюємо онлайн: замовлення приймаємо цілодобово, навіть під час відключень світла і тривог.']
    ] : [
      ['Честность', 'Пишем «в наличии» только о том, что есть на складе, а отзывы показываем только настоящие. Чего нет — честно пишем «под заказ» и называем срок.'],
      ['Делаем работу за вас', son ? 'Бесплатно подберём матрас под ваш вес, привычки сна и бюджет — вам не нужно разбираться самому.' : 'Бесплатно подберём свет, мебель и декор и рассчитаем освещение по плану или фото комнаты.'],
      ['Слово = дата', 'Называем конкретную дату доставки. Не успели вовремя — дарим 5% на следующую покупку.'],
      ['Только официально', son ? 'Мы официальный дилер: гарантия производителя от 1 до 10 лет в зависимости от бренда. Никаких подделок и «серых» товаров.' : 'Мы официальный дилер брендов на сайте: оригинальные товары с гарантией производителя. Никаких подделок и «серых» товаров.'],
      ['Всегда на связи', 'Работаем онлайн: заказы принимаем круглосуточно, даже во время отключений света и тревог.']
    ];
    if (!document.getElementById('npw-val-css')) {
      var st = document.createElement('style'); st.id = 'npw-val-css';
      st.textContent = '.npw-val{margin:24px 0 32px;padding:22px 24px;border-radius:14px;font-size:16px;line-height:1.5;' + (son ? 'background:#111;color:#ddd;border:1px solid #333' : 'background:#faf7f1;color:#333;border:1px solid #e3dccd') + '}' +
        '.npw-val-k{color:#C5B584;font-weight:600;font-size:13px;letter-spacing:.06em;text-transform:uppercase;margin:0 0 8px}' +
        '.npw-val-m{margin:0 0 20px;font-size:17px}' +
        '.npw-val ol{list-style:none;margin:0;padding:0;display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}' +
        '.npw-val li{display:flex;gap:12px;align-items:flex-start;margin:0}' +
        '.npw-val li i{flex:0 0 28px;height:28px;border-radius:50%;background:#C5B584;color:#111;font-style:normal;font-weight:700;display:flex;align-items:center;justify-content:center}' +
        '.npw-val b{display:block;font-weight:600;' + (son ? 'color:#fff' : 'color:#1d1d1b') + '}.npw-val li span small{display:block;font-size:14px;margin-top:2px;' + (son ? 'color:#aaa' : 'color:#666') + '}';
      document.head.appendChild(st);
    }
    var box = document.createElement('div'); box.className = 'npw-val';
    box.innerHTML = '<div class="npw-val-k">' + M[0] + '</div><p class="npw-val-m">' + M[1] + '</p>' +
      '<div class="npw-val-k">' + (ua ? 'Наші 5 цінностей' : 'Наши 5 ценностей') + '</div><ol>' +
      V.map(function (v, i) { return '<li><i>' + (i + 1) + '</i><span><b>' + v[0] + '</b><small>' + v[1] + '</small></span></li>'; }).join('') + '</ol>';
    anchor.after(box);
  }

  /* ---------- DoctorDeco, світильник: «Чи підійде вам» — відповіді саме про цю модель з її характеристик (Ігор, 30.12.2026).
     Лише факти зі сторінки: площа — з люменів (або орієнтовно з цоколя), лампи, вологість (IP), діммер. Немає даних — рядка немає. ---------- */
  function initDecoFit() {
    if (!/doctordeco\.com\.ua$/.test(location.hostname) || document.querySelector('.npw-fit') || !document.querySelector('.good-page')) return;
    var crumbs = ((document.querySelector('.breadcrumbs, [class*="bread"]') || {}).textContent || '').replace(/\s+/g, ' ');
    if (!/Світло/.test(crumbs)) return;
    var h1 = ((document.querySelector('h1') || {}).textContent || '').replace(/\s+/g, ' ');
    if (/лампа|лампочк/i.test(h1) && !/настільн|підлогов/i.test(h1)) return;
    var ch = {};
    [].forEach.call(document.querySelectorAll('.goods-characteristics-item'), function (x) {
      var t = x.querySelector('.goods-characteristics-title'), v = x.querySelector('.goods-characteristics-name');
      if (t && v) ch[t.textContent.replace(/[:\s]+$/, '').trim()] = v.textContent.replace(/\s+/g, ' ').trim();
    });
    if (Object.keys(ch).length >= 3) return fitGo(ch);
    // таблиця на сторінці порожня → характеристики з офіційного сайту бренду (tools/brand_chars.py → np/deco_chars.json)
    fetch('https://ikurilo-arch.github.io/doctorson-feeds/np/deco_chars.json?h=' + Math.floor(Date.now() / 3600000)).then(function (r) { return r.json(); }).then(function (j) {
      var path = location.pathname.replace(/^\/(uk|ru)(?=\/)/, ''), v = j[path] || [];
      v.forEach(function (x) { if (!ch[x[0]]) ch[x[0]] = x[1]; });
      fitGo(ch);
    }).catch(function () { fitGo(ch); });
  }
  function fitGo(ch) {
    if (document.querySelector('.npw-fit')) return;
    var crumbs = ((document.querySelector('.breadcrumbs, [class*="bread"]') || {}).textContent || '').replace(/\s+/g, ' ');
    var h1 = ((document.querySelector('h1') || {}).textContent || '').replace(/\s+/g, ' ');
    var desc = [].map.call(document.querySelectorAll('.good-page-desc'), function (x) { return x.textContent; }).join(' ').replace(/\s+/g, ' ');  // лише опис товару, не сусідні картки
    var all = (h1 + ' | ' + Object.keys(ch).map(function (k) { return k + ': ' + ch[k]; }).join(' | ') + ' | ' + desc).replace(/Е(?=\d)/g, 'E');
    var src = (ch['Джерело світла'] || (all.match(/(?:Цоколь \/ джерело світла|цоколь)\s*:?\s*([^.|]{1,40})/i) || [])[1] || '');
    var bm = (src + ' ' + h1).replace(/Е(?=\d)/g, 'E').match(/\b(E27|E14|GU10|GU5[.,]3|G9|G4|GX53|R7S)\b/i);
    var base = bm ? bm[1].toUpperCase().replace(',', '.') : '';
    var led = !base && /LED|світлодіод/i.test(src + ' ' + h1);
    var srcN = src.replace(/\b(?:E27|E14|GU10|GU5[.,]3|G9|G4|GX53|R7S)\b/gi, ' ');
    var n = +((all.match(/Кількість ламп\s*:?\s*(\d{1,2})/i) || srcN.match(/(\d{1,2})\s*[xх×]\s*\d/i) || srcN.match(/[xх×]\s*(\d{1,2})\b/i) || [])[1]) || 1;
    var lmM = (ch['Світловий потік'] || '').match(/(\d[\d\s]{1,6})/) || all.match(/(\d{2,5})\s*(?:лм|lm|lumen|люмен)/i);
    var lm = lmM ? parseInt(lmM[1].replace(/\s/g, ''), 10) : 0, est = '';
    var LMB = { E27: 800, E14: 470, GU10: 400, 'GU5.3': 400, G9: 350, G4: 150, GX53: 600, R7S: 1500 };
    if (!lm && base && LMB[base]) { lm = LMB[base] * n; est = 'base'; }
    if (!lm && led) {
      var wm = (ch['MAX потужність ламп/діодів, Вт'] || '').match(/(\d+(?:[.,]\d)?)/) || src.match(/(\d{1,2})\s*[xх×]\s*(\d+(?:[.,]\d)?)\s*W/i) || all.match(/Потужність\s*:?\s*(\d+(?:[.,]\d)?)\s*(?:Вт|W)/i);
      if (wm) { var W = wm[2] ? +wm[1] * parseFloat(wm[2].replace(',', '.')) : parseFloat(wm[1].replace(',', '.')); if (W > 0 && W < 300) { lm = Math.round(W * 90); est = 'led'; } }
    }
    var ipAll = all.match(/IP\s?(\d)(\d)/g) || [], ip = 0;
    ipAll.forEach(function (x) { var v = +x.replace(/\D/g, ''); if (v > ip) ip = v; });
    var incl = /Лампи у комплекті\s*:?\s*Так|лампи (?:входять|в комплекті)(?! не)/i.test(all) ? 1 : /Купуються окремо|лампи не входять|не входять до комплекту/i.test(all) ? -1 : 0;
    var dim = /Димірув|диммер|діммер|dimmable|з регулюванням яскравості/i.test(all);
    var kind = /Вуличн/.test(crumbs) ? 'out' : /Точков|Спрямоване|Трек|Вбудован/.test(crumbs) ? 'spot' : /Бра|Настінн|Торшер|Настільн/.test(crumbs) ? 'acc' : /Люстр|Підвіс|Стельов/.test(crumbs) ? 'main' : 'main';
    function f(x) { return String(x).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
    var rows = [], OK = '✓', I = '●', W8 = '⚠';
    if (lm) {
      var how = est === 'base' ? ' (орієнтовно, з ' + (n > 1 ? n + ' лампами ' : 'лампою ') + base + ' по ~' + LMB[base] + ' лм, як стара ' + (base === 'E27' ? '60' : '40') + ' Вт)' : est === 'led' ? ' (орієнтовно за потужністю)' : '';
      if (kind === 'main') {
        var a = Math.floor(lm / 150), a2 = Math.floor(lm / 250);
        if (a >= 4) rows.push([I, 'Світло <b>~' + f(lm) + ' лм</b>' + how + '. Як основне світло вистачить на кімнату до <b>~' + (a > 50 ? '50+' : a) + ' м²</b> (вітальня, спальня)' + (a2 >= 3 ? ', для кухні чи кабінету — до ~' + a2 + ' м²' : '') + '.']);
        else rows.push([I, 'Світло <b>~' + f(lm) + ' лм</b>' + how + ' — це м’яке декоративне світло. Для основного освітлення кімнати додайте ще світильник.']);
      } else if (kind === 'spot') {
        if (lm >= 150) rows.push([I, 'Один світильник дає <b>~' + f(lm) + ' лм</b>' + how + '. Для загального світла в кімнаті <b>15 м²</b> потрібно <b>~' + Math.ceil(15 * 150 / lm) + ' шт.</b>, у коридорі 5 м² — ~' + Math.max(1, Math.ceil(5 * 100 / lm)) + ' шт.']);
        else rows.push([I, 'Світло <b>~' + f(lm) + ' лм</b> — це підсвітка (сходи, доріжка, ніша), а не освітлення приміщення.']);
      } else if (kind === 'acc') {
        rows.push([I, 'Світло <b>~' + f(lm) + ' лм</b>' + how + '. Це ' + (lm >= 600 ? 'яскраве додаткове світло — вистачить для читання' : 'м’яке додаткове світло для затишку') + '. Основне світло в кімнаті — люстра або стельовий світильник.']);
      } else if (kind === 'out' && lm < 150) {
        rows.push([I, 'Світло <b>~' + f(lm) + ' лм</b> — орієнтир і підсвітка доріжки чи фасаду, не для освітлення двору.']);
      }
    }
    if (incl === 1) rows.push([OK, '<b>Лампи в комплекті</b> — можна вмикати одразу.']);
    else if (led && incl !== -1) rows.push([OK, '<b>Вбудовані світлодіоди</b> — лампи окремо купувати не потрібно.']);
    else if (base && incl === -1) rows.push([W8, 'Лампи купуються окремо: потрібно <b>' + (n > 1 ? n + ' × ' : '') + base + '</b>.' + (document.querySelector('.npw-bulbs') ? ' Підібрали лампи з наявності — <a href="#" data-npw-bl style="color:#9C8C5C">дивіться нижче</a>.' : '')]);
    if (ip) {
      var IPs = 'IP' + ip;
      if (kind === 'out') rows.push(ip >= 65 ? [OK, '<b>' + IPs + '</b> — для вулиці в будь-яку погоду, не боїться дощу й снігу.'] : ip >= 54 ? [OK, '<b>' + IPs + '</b> — для вулиці: витримує дощ і пил.'] : ip >= 44 ? [W8, '<b>' + IPs + '</b> — для вулиці лише <b>під навісом</b> (ганок, тераса), не під прямим дощем.'] : [W8, '<b>' + IPs + '</b> — для вулиці не підходить, лише для приміщень.']);
      else rows.push(ip >= 65 ? [OK, '<b>' + IPs + '</b> — можна у ванній, навіть у душовій зоні.'] : ip >= 44 ? [OK, '<b>' + IPs + '</b> — можна у ванній (над дзеркалом, на стелі поза душем) і на кухні.'] : [I, '<b>' + IPs + '</b> — для сухих кімнат. <b>У ванну не підходить</b> — там потрібен IP44 і вище.']);
    }
    if (dim) rows.push([OK, '<b>Працює з діммером</b> — яскравість можна регулювати.']);
    if (/читання/i.test(ch['Призначення'] || '')) rows.push([OK, 'Є <b>окрема лампа для читання</b> — зручно біля ліжка: читаєте, не вмикаючи загальне світло.']);
    if (/USB/i.test(ch['Особливості'] || '')) rows.push([OK, 'Є <b>USB-роз’єм</b> — можна заряджати телефон просто від світильника.']);
    var sw = (ch['Особливості'] || '').match(/Вимикач[^,;|]*/i);
    if (sw) rows.push([OK, '<b>' + sw[0] + '</b> — окремий вимикач на стіні не потрібен' + (/дроті/i.test(sw[0]) && ch['Довжина дроту'] ? ', дріт ' + Math.round(parseFloat(ch['Довжина дроту'])) + ' см' : '') + '.']);
    if (rows.length < 2) return;
    var b = el('div', 'npw-fit');
    b.setAttribute('style', 'margin:16px 0;padding:16px 18px;border:1px solid #e4ded1;border-left:2px solid #C5B584;background:#fff;font-size:14px;line-height:1.55;color:#333');
    b.innerHTML = '<div style="display:flex;align-items:center;gap:10px;font-size:15px;color:#1d1d1b;margin-bottom:8px"><span style="line-height:0">' + NPW_ICO('tip', 24) + '</span>Чи підійде вам</div>' +
      rows.map(function (r) { return '<div style="display:flex;gap:10px;padding:5px 0"><span style="flex:none;width:16px;text-align:center;color:' + (r[0] === W8 ? '#B8860B' : r[0] === OK ? '#5E8C61' : '#C5B584') + '">' + r[0] + '</span><span>' + r[1] + '</span></div>'; }).join('') +
      '<div style="margin-top:8px;padding-top:8px;border-top:1px dashed #e3dccd;font-size:13px;color:#555">Сумніваєтесь? Надішліть фото чи план кімнати — <a href="#pidbir" style="color:#9C8C5C">підберемо світло безкоштовно</a>.</div>';
    var adv = document.querySelector('.npw-adv'), after = document.querySelector('.npw-dwhy') || [].filter.call(document.querySelectorAll('.good-page-btn-wrap'), function (w) { return !w.closest('.mobile-price-fixed'); })[0];
    if (adv) adv.parentNode.insertBefore(b, adv);
    else if (after) after.parentNode.insertBefore(b, after.nextSibling);
    else return;
    var bl = b.querySelector('[data-npw-bl]');
    if (bl) bl.onclick = function (e) { e.preventDefault(); var x = document.querySelector('.npw-bulbs'); if (x) x.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  }

  /* ---------- обидва сайти: «Порадник» — нюанси, про які клієнт не знає, перш ніж купити ---------- */
  function initAdvisor() {
    if (window.__npwAdv) return;
    var son = /doctorson\.com\.ua$/.test(location.hostname), deco = /doctordeco/.test(location.hostname);
    if (!son && !deco) return;
    var HOME = 'npw_home', home = {};
    try { home = JSON.parse(localStorage.getItem(HOME) || '{}') || {}; } catch (e) {}
    function saveHome() { try { localStorage.setItem(HOME, JSON.stringify(home)); } catch (e) {} }
    function box(title, html, after) {
      if (!after || document.querySelector('.npw-adv')) return null;
      var b = el('div', 'npw-adv');
      b.setAttribute('style', 'margin:16px 0;padding:16px 18px;border:1px solid #e4ded1;border-left:2px solid #C5B584;background:#fff;font-size:14px;line-height:1.55;color:#333');
      b.innerHTML = '<div style="display:flex;align-items:center;gap:10px;font-weight:400;font-size:15px;color:#1d1d1b;margin-bottom:8px"><span style="line-height:0">' + NPW_ICO('tip', 24) + '</span>' + title + '</div><div class="npw-adv-c"></div>';
      b.querySelector('.npw-adv-c').innerHTML = html;
      after.parentNode.insertBefore(b, after.nextSibling);
      window.__npwAdv = true; return b;
    }
    var chip = 'display:inline-block;margin:6px 6px 0 0;padding:6px 12px;border:1px solid #ccc;border-radius:16px;background:#fff;font:inherit;font-size:13px;cursor:pointer;color:#1d1d1b';
    if (son) {   // матрац: розмір — це спальне місце, а не габарит ліжка
      if (!document.querySelector('.good-page__title') || !/матрац|топер/i.test(document.title)) return;
      var sel = document.querySelector('.js_good_variants_select') || document.querySelector('.good-page__buttons');
      box('Як не помилитися з розміром',
        'Розмір матраца (напр. <b>160×200</b>) — це <b>спальне місце</b>, тобто внутрішній розмір рами або решітки ліжка, а <b>не загальний габарит</b> ліжка. ' +
        'Поміряйте рулеткою всередині рами. Якщо сумніваєтесь — надішліть фото ліжка менеджеру, підкажемо.', sel && (sel.closest('.good-page__variants') || sel));
      return;
    }
    var crumbs = ((document.querySelector('.breadcrumbs, [class*="bread"]') || {}).textContent || '').replace(/\s+/g, ' ');
    var h1 = ((document.querySelector('h1') || {}).textContent || '');
    var after = document.querySelector('.npw-dwhy') || document.querySelector('.good-page-btn-wrap');
    if (!after || !document.querySelector('.good-page')) return;
    var ch = {};
    [].forEach.call(document.querySelectorAll('.goods-characteristics-item'), function (x) {
      var t = x.textContent.replace(/\s+/g, ' ').trim(), m = t.match(/^(Висота|Діаметр|Матеріал|Склад|Ворс|Довжина|Ширина)\s*:?\s*(.+)$/);
      if (m) ch[m[1]] = m[2];
    });
    function cm(v) { var m = String(v || '').match(/([\d.,]+)\s*(mm|мм|cm|см)?/i); if (!m) return 0; var n = parseFloat(m[1].replace(',', '.')); n = /mm|мм/i.test(m[2] || '') ? n / 10 : n; return n > 300 ? n / 10 : n; }  // у частини карток мм підписані як cm
    if (/Люстри|Підвіс/.test(crumbs) && !/Стельов/.test(crumbs)) {
      var b = box('Чи підійде до вашої стелі?', '', after); if (!b) return;
      var c = b.querySelector('.npw-adv-c');
      function draw() {
        var hh = cm(ch['Висота']), H = home.ceil;
        var q = 'Яка у вас висота стелі?<br>' + [2.5, 2.7, 2.9, 3.2].map(function (v) { return '<button type="button" data-c="' + v + '" style="' + chip + (H === v ? ';background:#1d1d1b;color:#fff' : '') + '">' + String(v).replace('.', ',') + (v === 3.2 ? '+ м' : ' м') + '</button>'; }).join('');
        if (!H) { c.innerHTML = q; }
        else {
          var t = '';
          if (hh > 0 && hh <= 150) {
            var left = Math.round((H * 100 - hh)) / 100;
            t = 'Світильник займає <b>~' + Math.round(hh) + ' см</b> по висоті. Під ним залишиться <b>~' + String(left).replace('.', ',') + ' м</b>. ' +
              (left >= 2.05 ? '✓ Під ним можна вільно ходити.' : left >= 1.6 ? '⚠ Ходити під ним незручно — вішайте <b>над столом, ліжком чи диваном</b> (над столом — 70–80 см від стільниці). Для центру кімнати краще стельовий світильник.' : '⚠ Для вашої стелі він завеликий. Краще стельовий світильник або підвіс із регульованим дротом.');
          } else if (hh > 150) {
            t = 'Висота регулюється (підвіс до ~' + Math.round(hh) + ' см) — дріт можна вкоротити під вашу стелю. Залиште під світильником не менше <b>2 м</b>, якщо під ним ходять, або <b>70–80 см</b> над столом.';
          } else {
            t = H <= 2.7 ? 'При стелі ' + String(H).replace('.', ',') + ' м під люстрою, де ходять, має лишатися <b>щонайменше 2 м</b> — тобто сам світильник до <b>' + Math.round(H * 100 - 205) + ' см</b>. Люстри «з ріжками» та довгі підвіси краще вішати над столом або ліжком, а в центр кімнати — стельовий.'
              : 'При стелі ' + String(H).replace('.', ',') + ' м світильник може займати до <b>' + Math.round(H * 100 - 205) + ' см</b>, і під ним усе одно буде зручно ходити.';
            t += ' Розміри цієї моделі уточнить менеджер.';
          }
          c.innerHTML = t + '<div style="margin-top:6px;color:#999;font-size:12px">Стеля ' + String(H).replace('.', ',') + ' м · <a href="#" data-r style="color:#9C8C5C">змінити</a></div>';
        }
        c.querySelectorAll('[data-c]').forEach(function (x) { x.onclick = function () { home.ceil = +x.getAttribute('data-c'); saveHome(); draw(); }; });
        var r = c.querySelector('[data-r]'); if (r) r.onclick = function (e) { e.preventDefault(); delete home.ceil; saveHome(); draw(); };
      }
      draw();
    } else if (/Бра/.test(crumbs)) {
      box('Перш ніж купити', 'Бра вішають на висоті <b>1,6–1,8 м</b> від підлоги, біля ліжка — <b>70–90 см</b> над матрацом. Перевірте, чи є в стіні вивід дроту в цьому місці: якщо немає — оберіть бра з вимикачем і шнуром у розетку або підкажемо модель.', after);
    } else if (/Ванн/.test(crumbs) || /ванн/i.test(h1)) {
      box('Для ванної важливо', 'Біля ванни чи душу потрібен захист <b>IP44 і вище</b>. Над дзеркалом достатньо IP44, у душовій зоні — IP65.', after);
    } else if (/Диван/.test(crumbs)) {
      box('Розкладний чи ні?', 'Розкладний диван <b>завжди трохи жорсткіший і менш зручний для сидіння</b>, ніж нерозкладний: механізм забирає місце м’якого наповнення. ' +
        'Якщо гості ночують раз на рік — краще зручний нерозкладний диван, а для гостей розкладне крісло чи якісний надувний матрац. Якщо спите на дивані щодня — тоді розкладний з ортопедичною основою.', after);
    } else if (/Килим/.test(crumbs + h1)) {
      var mat = (ch['Матеріал'] || ch['Склад'] || '') + ' ' + h1;
      box('Перш ніж купити килим', (/вовн|wool|шерст/i.test(mat) ? '⚠ Цей килим <b>з вовни</b>. Якщо в родині є алергія на шерсть — оберіть синтетику, віскозу чи бавовну. ' : 'Є алергія на шерсть, пил чи домашніх тварин? Обирайте <b>синтетику з коротким ворсом</b> — її легко чистити. ') +
        'Килим під диваном чи ліжком має заходити під них на <b>20–30 см</b>, під обіднім столом — виступати на <b>60 см</b> з кожного боку, щоб стільці не з’їжджали.', after);
    } else if (/Обідні столи|Столи/.test(crumbs) && !/Журнальн|консол/i.test(crumbs + h1)) {
      var bt = box('Скільки людей поміститься за столом', '', after); if (!bt) return;
      var ct = bt.querySelector('.npw-adv-c');
      function seats(shape, a, b) { return shape === 'r' ? Math.max(2, Math.floor(Math.PI * a / 60)) : Math.floor(a / 60) * 2 + (b >= 90 ? 2 : 0); }
      var gp = (document.querySelector('.good-page') || document.body).cloneNode(true);
      [].forEach.call(gp.querySelectorAll('[class*="npw-"], .goods-characteristics, script, style, form'), function (x) { x.remove(); });
      var txt = (gp.textContent || '').replace(/\s+/g, ' ');
      var mr = txt.match(/(?:Ø|діаметр\D{0,12})\s?(\d{2,3})\b/i), mq = null, ext2 = 0;
      var re = /(\d{2,3})(?:\s*[–-]\s*(\d{2,3}))?\s*[×xх*]\s*(\d{2,3})/g, mm;
      while ((mm = re.exec(txt))) { var L1 = +mm[1], W1 = +mm[3]; if (L1 >= 70 && L1 <= 320 && W1 >= 50 && W1 <= 150) { mq = [mm[0], L1, W1]; ext2 = +mm[2] || 0; break; } }
      var chL = cm(ch['Довжина']), chD = cm(ch['Діаметр']);
      if (mr && +mr[1] < 60) mr = null;
      var ext = /розкладн/i.test(crumbs + h1), sh = 'q', A = 160, B = 90;
      if (chD >= 60 && !chL) { sh = 'r'; A = Math.round(chD); mr = [0, A]; }
      else if (mq) { A = mq[1]; B = mq[2]; mr = null; }
      else if (mr) { sh = 'r'; A = +mr[1]; }
      var extTo = ext2 || 0;
      var known = !!(mr || mq);
      function drawT() {
        var n = seats(sh, A, B), room = sh === 'r' ? (A + 180) + '×' + (A + 180) : (A + 180) + '×' + (B + 180);
        ct.innerHTML = (known ? '' : 'Оберіть розмір столу:<br>') +
          '<button type="button" data-s="r" style="' + chip + (sh === 'r' ? ';background:#1d1d1b;color:#fff' : '') + '">Круглий</button><button type="button" data-s="q" style="' + chip + (sh === 'q' ? ';background:#1d1d1b;color:#fff' : '') + '">Прямокутний</button><br>' +
          (sh === 'r' ? [90, 100, 120, 140, 160].map(function (d) { return '<button type="button" data-d="' + d + '" style="' + chip + (A === d ? ';background:#1d1d1b;color:#fff' : '') + '">Ø' + d + '</button>'; }).join('')
            : [[120, 80], [140, 90], [160, 90], [180, 90], [200, 100], [240, 100]].map(function (d) { return '<button type="button" data-d="' + d.join('x') + '" style="' + chip + (A === d[0] && B === d[1] ? ';background:#1d1d1b;color:#fff' : '') + '">' + d[0] + '×' + d[1] + '</button>'; }).join('')) +
          '<div style="margin-top:10px">За столом <b>' + (sh === 'r' ? 'Ø' + A : A + '×' + B) + ' см</b> зручно сидять <b>' + n + ' ' + (n < 5 ? 'людини' : 'людей') + '</b>' + (sh === 'q' && B >= 90 ? ' (з торців — по одному)' : '') + '.' +
          (ext ? (extTo > A && sh === 'q' ? ' Розкладений до <b>' + extTo + ' см</b> — до <b>' + seats('q', extTo, B) + ' людей</b>.' : ' Розкладений — ще <b>+2–4 місця</b> для гостей.') : '') +
          '<br>Кімната під стіл зі стільцями: щонайменше <b>' + room + ' см</b> (по 90 см з кожного боку, щоб відсунути стілець).</div>';
        ct.querySelectorAll('[data-s]').forEach(function (x) { x.onclick = function () { sh = x.getAttribute('data-s'); A = sh === 'r' ? 120 : 160; B = 90; extTo = 0; drawT(); }; });
        ct.querySelectorAll('[data-d]').forEach(function (x) { x.onclick = function () { var v = x.getAttribute('data-d').split('x'); A = +v[0]; B = +(v[1] || 0); extTo = 0; drawT(); }; });
      }
      drawT();
    } else if (/Точков|Спрямоване|Трек/.test(crumbs)) {
      box('Який кут світла потрібен', 'Кут розсіювання визначає, що освітить світильник: <b>8–15°</b> — вузький промінь, підсвітити картину, вазу чи нішу; <b>24–36°</b> — акцент на столі чи стільниці; <b>45–60°</b> — рівне загальне світло в кімнаті чи коридорі. ' +
        'Точкові ставлять з кроком <b>~1–1,2 м</b> і не ближче 50 см до стіни. Не впевнені — <a href="#pidbir" style="color:#9C8C5C">розрахуємо безкоштовно</a>.', after);
    } else if (/Стільці|Крісла/.test(crumbs)) {
      box('Чи буде зручно', 'Звичайна висота сидіння — <b>45–48 см</b> при столі висотою 75 см. Між сидінням і стільницею має бути <b>~28–30 см</b>. Якщо стілець з підлокітниками — перевірте, щоб вони заходили під стіл.', after);
    }
    if (!document.querySelector('.npw-adv') && /Світло/.test(crumbs)) { var b0 = box('Порада від Doctor Svet', '', after); if (b0) b0.querySelector('.npw-adv-c').remove(); }
    var adv = document.querySelector('.npw-adv');
    if (adv && /Світло/.test(crumbs)) {
      var kk = 0;
      [].forEach.call(document.querySelectorAll('.goods-characteristics-item'), function (x) { var m = x.textContent.match(/Кольорова температура\D*(\d{4})/); if (m) kk = +m[1]; });
      var kt = kk ? (kk <= 2800 ? 'тепле, затишне — для спальні й вітальні' : kk <= 3300 ? 'тепле-нейтральне — універсальне, добре для кухні та вітальні' : 'нейтральне, «робоче» — для кабінету, ванної, кухонної стільниці') : '';
      var d = el('div'); d.setAttribute('style', 'margin-top:8px;padding-top:8px;border-top:1px dashed #e3dccd;font-size:13px;color:#555');
      d.innerHTML = (kt ? 'Світло <b>' + kk + ' K</b> — ' + kt + '. ' : 'Вдома найкомфортніше <b>2700–3000 K</b> (тепле світло), для роботи — 4000 K. ') +
        'Одна люстра на всю кімнату — застаріле рішення: затишок дають 2–3 рівні світла (основне + бра/торшер + підсвітка). ' +
        '<a href="https://www.instagram.com/doctorsvet.com.ua/" target="_blank" rel="noopener" style="color:#9C8C5C">Більше порад у Doctor Svet</a> · <a href="#pidbir" style="color:#9C8C5C">безкоштовний розбір вашого світла</a>';
      adv.appendChild(d);
    }
  }

  /* фірмові лінійні іконки (як іконки шапки сайту): чорна лінія + золотий акцент */
  var NPW_ICO = (function () {
    var G = '#C5B584';
    function svg(w, body) { return '<svg width="' + w + '" height="' + w + '" viewBox="0 0 48 48" fill="none" stroke="#1d1d1b" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + '</svg>'; }
    var P = {
      liv: '<path d="M8 30v-8a4 4 0 0 1 4-4h24a4 4 0 0 1 4 4v8"/><path d="M5 26a3 3 0 0 1 6 0v6h26v-6a3 3 0 0 1 6 0v10H5z"/><path d="M9 36v3M39 36v3"/><path d="M16 18v-4M32 18v-4" stroke="' + G + '"/>',
      bed: '<path d="M6 38V12M42 38V26"/><path d="M6 30h36v-4a4 4 0 0 0-4-4H20v8"/><rect x="10" y="22" width="8" height="5" rx="2.5" stroke="' + G + '"/><path d="M6 34h36"/>',
      lamp: '<path d="M24 4v10"/><path d="M14 26a10 10 0 0 1 20 0z"/><path d="M20 30a4 4 0 0 0 8 0" stroke="' + G + '"/><path d="M24 36v2M16 34l-2 2M32 34l2 2" stroke="' + G + '"/>',
      kit: '<path d="M10 22h28v12a6 6 0 0 1-6 6H16a6 6 0 0 1-6-6z"/><path d="M6 22h4M38 22h4"/><path d="M18 16c0-3 3-3 3-6M26 16c0-3 3-3 3-6" stroke="' + G + '"/>',
      kid: '<circle cx="24" cy="27" r="11"/><circle cx="15" cy="15" r="4"/><circle cx="33" cy="15" r="4"/><circle cx="20" cy="25" r="1" stroke="' + G + '"/><circle cx="28" cy="25" r="1" stroke="' + G + '"/><path d="M21 31a4 4 0 0 0 6 0" stroke="' + G + '"/>',
      bath: '<path d="M6 24h36v4a10 10 0 0 1-10 10H16A10 10 0 0 1 6 28z"/><path d="M12 24V10a4 4 0 0 1 8 0"/><path d="M14 38l-2 4M34 38l2 4"/><path d="M20 14v2M17 17v2M23 17v2" stroke="' + G + '"/>',
      hall: '<path d="M12 42V6h24v36"/><path d="M6 42h36"/><circle cx="30" cy="25" r="1.5" stroke="' + G + '"/>',
      off: '<rect x="8" y="10" width="32" height="20" rx="2"/><path d="M20 38h8M24 30v8"/><path d="M14 20h8" stroke="' + G + '"/>',
      out: '<path d="M24 42V26"/><path d="M24 6c8 0 12 6 12 12s-5 9-12 9-12-3-12-9 4-12 12-12z"/><path d="M8 42h32"/><circle cx="38" cy="10" r="3" stroke="' + G + '"/>',
      bulb: '<path d="M18 30c-3-2-6-6-6-11a12 12 0 0 1 24 0c0 5-3 9-6 11v4H18z"/><path d="M19 38h10M21 42h6"/><path d="M24 30v-8l-3-3M24 22l3-3" stroke="' + G + '"/>',
      tip: '<path d="M18 30c-3-2-6-6-6-11a12 12 0 0 1 24 0c0 5-3 9-6 11v4H18z"/><path d="M19 38h10M21 42h6"/><path d="M24 30v-8l-3-3M24 22l3-3" stroke="' + G + '"/>',
      gift: '<rect x="8" y="18" width="32" height="22"/><path d="M6 12h36v6H6zM24 12v28"/><path d="M24 12c-4-6-11-6-11-1s7 1 11 1c4 0 11 4 11-1s-7-5-11 1" stroke="' + G + '"/>',
      fem: '<circle cx="24" cy="16" r="8"/><path d="M10 42c0-8 6-14 14-14s14 6 14 14"/><path d="M30 9c3 1 5 3 5 6" stroke="' + G + '"/>',
      male: '<circle cx="24" cy="15" r="8"/><path d="M10 42c0-8 6-14 14-14s14 6 14 14"/><path d="M24 29l-3 5 3 8 3-8z" stroke="' + G + '"/>',
      love: '<path d="M24 40S7 30 7 18a9 9 0 0 1 17-4 9 9 0 0 1 17 4c0 12-17 22-17 22z"/><path d="M15 17a4 4 0 0 1 4-4" stroke="' + G + '"/>',
      work: '<rect x="6" y="14" width="36" height="26"/><path d="M18 14V9h12v5"/><path d="M6 25h36" stroke="' + G + '"/>',
      home: '<path d="M8 22L24 9l16 13"/><path d="M12 19v21h24V19"/><path d="M21 40V29h6v11" stroke="' + G + '"/>',
      self: '<path d="M24 6l5 11 12 1-9 8 3 12-11-6-11 6 3-12-9-8 12-1z"/><circle cx="24" cy="24" r="3" stroke="' + G + '"/>',
      tree: '<path d="M24 6l10 14h-5l8 11H11l8-11h-5z"/><path d="M24 31v9M18 40h12"/><circle cx="24" cy="6" r="1.5" stroke="' + G + '"/>',
      cake: '<rect x="8" y="24" width="32" height="16"/><path d="M8 31c4 3 8-3 12 0s8 3 12 0 6-2 8 0"/><path d="M16 24v-6M24 24v-6M32 24v-6" /><path d="M16 14v1M24 14v1M32 14v1" stroke="' + G + '"/>',
      rings: '<circle cx="18" cy="28" r="10"/><circle cx="30" cy="28" r="10"/><path d="M27 12l3-4 3 4-3 3z" stroke="' + G + '"/>',
      cal: '<rect x="7" y="10" width="34" height="30"/><path d="M7 18h34M16 6v8M32 6v8"/><path d="M15 26h4M15 32h4M23 26h4M31 26h4" stroke="' + G + '"/>',
      filter: '<path d="M8 14h20M36 14h4M8 34h4M20 34h20"/><circle cx="32" cy="14" r="4" stroke="' + G + '"/><circle cx="16" cy="34" r="4" stroke="' + G + '"/><path d="M8 24h10M26 24h14"/><circle cx="22" cy="24" r="4"/>'
    };
    return function (k, w) { return P[k] ? svg(w || 40, P[k]) : ''; };
  })();

  /* ---------- DoctorDeco: єдиний стиль усіх наших блоків (айдентика сайту: Onest, чорний + золото #C5B584, прямі кути, розріджені великі літери) ---------- */
  function initDecoStyle() {
    if (!/doctordeco/.test(location.hostname) || document.getElementById('npw-ds')) return;
    var C = '.npw-rs-home,.npw-f,.npw-f-btn,.npw-adv,.npw-dwhy,.npw-lq,.npw-lq-ban,.npw-rs,.npw-cart-trust,.npw-bulbs,.npw-dd-bar';
    function all(sfx) { return C.split(',').map(function (c) { return c + sfx; }).join(','); }
    var st = el('style'); st.id = 'npw-ds';
    st.textContent =
      all('') + '{font-family:Onest,Arial,sans-serif!important;border-radius:0!important}' +
      all(' *:not(input[type=range])') + '{border-radius:0!important;font-family:inherit}' +
      all(' b') + ',' + all(' strong') + '{font-weight:500!important}' +
      all(' h3') + ',' + all(' h4') + '{font-weight:400!important}' +
      '.npw-ey{display:block;font-size:11px;letter-spacing:.32em;text-transform:uppercase;color:#C5B584;margin:0 0 10px}' +
      '.npw-btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;padding:15px 26px;border:0;background:#C5B584;color:#1d1d1b;font:inherit;font-size:13px;letter-spacing:.18em;text-transform:uppercase;cursor:pointer;text-decoration:none}' +
      '.npw-btn:hover{background:#b9a873}.npw-btn.o{background:transparent;border:1px solid #1d1d1b}.npw-btn.o:hover{background:#1d1d1b;color:#fff}' +
      /* кнопки всередині наших вікон — як на сайті */
      '.npw-rs-go,.npw-lq-go,.npw-f-mb button.k,.npw-f-more{background:#C5B584!important;color:#1d1d1b!important;border:0!important;letter-spacing:.12em;text-transform:uppercase;font-size:13px!important;font-weight:400!important;padding:16px 22px!important}' +
      '.npw-rs h2,.npw-lq h2,.npw-rs h3,.npw-lq h3{font-weight:400!important}' +
      '.npw-f-l h4,.npw-adv h4{letter-spacing:.25em!important;font-size:11px!important}' +
      '.npw-dwhy li i,.npw-why li i{color:#C5B584}';
    document.head.appendChild(st);
  }

  /* ---------- DoctorDeco: меню — назви груп у стилі айдентики (великі розріджені, золото) і клікабельні: «Люстри» = усі люстри ---------- */
  /* ---------- DoctorDeco: Google Ads — тег і конверсія «Покупка» з сумою замовлення ---------- */
  function initDecoAdsConv() {
    if (!/doctordeco/.test(location.hostname) || window.__npwAds) return;
    window.__npwAds = true;
    var AW = 'AW-18656850060', SEND = 'AW-18656850060/Vqd4CIPT-tQdEIzho8BF', KEY = 'npw_ads_order';
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    var sc = document.createElement('script'); sc.async = true; sc.src = 'https://www.googletagmanager.com/gtag/js?id=' + AW;
    document.head.appendChild(sc);
    window.gtag('js', new Date()); window.gtag('config', AW);
    if (/order_confirmed|success-purchase/.test(location.pathname)) {
      var o = null; try { o = JSON.parse(sessionStorage.getItem(KEY) || 'null'); sessionStorage.removeItem(KEY); } catch (e) {}
      if (!o || Date.now() - (o.at || 0) > 60 * 60 * 1000) return;     // лише одне спрацювання на замовлення
      window.gtag('event', 'conversion', { send_to: SEND, value: o.v || 1, currency: 'UAH', transaction_id: o.id });
      return;
    }
    document.addEventListener('click', function (ev) {
      if (!ev.target || !ev.target.closest || !ev.target.closest('#do_order_btn')) return;
      var t = (document.querySelector('.cart-edit-all-sum-price') || {}).textContent || '';
      var v = parseInt(t.replace(/[^\d]/g, ''), 10) || 0;
      try { sessionStorage.setItem(KEY, JSON.stringify({ v: v, at: Date.now(), id: 'dd' + Date.now() })); } catch (e) {}
    }, true);
  }

  function initDecoMenu() {
    if (!/doctordeco/.test(location.hostname) || window.__npwMenu) return;
    window.__npwMenu = true;
    var map = {};
    document.querySelectorAll('a.footer-menu-link').forEach(function (a) { var h = a.getAttribute('href') || ''; if (h && h[0] !== '#' && h.indexOf('filters=') < 0) map[a.textContent.trim().toLowerCase()] = h; });
    var st = el('style');
    st.textContent = '@media(min-width:992px){.header-nav-hover-title .header-nav-hover-link{font-size:13px!important;letter-spacing:.18em;text-transform:uppercase;color:#A8925A!important}' +
      '.header-nav-hover-title a.header-nav-hover-link:hover,.header-nav-hover-title a.npw-mt:hover{color:#1d1d1b!important}}' +
      '.npw-mall{font-weight:500}';
    document.head.appendChild(st);
    document.querySelectorAll('div.header-nav-hover-link').forEach(function (d) {
      var name = d.textContent.trim(), href = map[name.toLowerCase()];
      if (!href) return;
      if (/^https?:/.test(href) === false) href = location.origin + href;
      // комп'ютер: назва групи стає посиланням
      d.innerHTML = '<a class="npw-mt" href="' + href + '" style="color:inherit;text-decoration:none">' + name + '</a>';
      d.querySelector('a').addEventListener('click', function (e) {
        if (window.innerWidth < 992) { e.preventDefault(); return; }   // на телефоні назва відкриває підменю, як і раніше
        e.stopPropagation();
      });
      // телефон: перший пункт підменю «Усі …»
      var wrap = d.closest('.header-nav-hover-item'); wrap = wrap && wrap.querySelector('.menu-children-wrap');
      var first = wrap && wrap.querySelector('.menu-children-item');
      if (first && !wrap.querySelector('.npw-mall')) {
        var it = el('div', 'menu-children-item npw-mall-wrap');
        it.innerHTML = '<a class="menu-children-link npw-mall" href="' + href + '">Усі: ' + name.toLowerCase() + ' →</a>';
        first.parentNode.insertBefore(it, first);
      }
    });
  }

  /* ---------- DoctorDeco: власні фільтри (дані: np/deco_filter.json, make_deco_filter.py) ---------- */
  function initDecoFilter() {
    if (!/doctordeco/.test(location.hostname) || window.__npwF) return;
    var dl = document.querySelector('.js_data_let'), top = document.querySelector('.sorting-top-block');
    if (!dl || !top) return;
    var CID = +dl.getAttribute('data-cat_id'); if (!CID) return;
    window.__npwF = true;
    fetch(NPW_BASE + 'deco_filter.json?h=' + Math.floor(Date.now() / 3600000)).then(function (r) { return r.json(); }).then(function (J) {
      var all = (J.d || []).filter(function (x) { return x.c.indexOf(CID) >= 0; });
      all.forEach(function (x) {   // у файлі скорочені адреси
        if (x.u.indexOf('http') !== 0) x.u = 'https://doctordeco.com.ua/uk/' + x.u;
        if (x.i && x.i.indexOf('http') !== 0) x.i = 'https://doctordeco.com.ua/storage/market/' + x.i;
      });
      function term(b) { b = String(b || '').toLowerCase(); return /laskasas|domkapa/.test(b) ? 'орієнтовно 2,5–3 місяці' : /samoa/.test(b) ? 'близько 2 місяців' : /schuller/.test(b) ? 'до 1,5 місяця' : /eglo|nomon|ideal/.test(b) ? 'до 1 місяця' : 'строк назве менеджер'; }
      if (all.length < 6) return;
      var root = all[0].c[all[0].c.length - 1], light = root === 3, furn = root === 2;
      // одна кнопка «Фільтри» — штатна кнопка сайту відкриває наші фільтри (штатні — за посиланням усередині)
      var bypass = false;
      document.addEventListener('click', function (e) {
        var t = e.target.closest && e.target.closest('.filter-sorting-title');
        if (!t || bypass) return;
        e.preventDefault(); e.stopImmediatePropagation(); open();
      }, true);
      function siteFilters() { m.remove(); document.body.classList.add('npw-sf'); var t = document.querySelector('.filter-sorting-title'); if (t) { bypass = true; t.click(); bypass = false; } }
      // один фільтр: стару бічну панель сайту ховаємо (лишається доступною через «Показати також під замовлення»)
      var hs = el('style'); hs.textContent = 'body:not(.npw-sf) .filter__holder.js-filter-block{display:none!important}' +
        '@media(min-width:992px){body:not(.npw-sf) .js__goods_list{width:100%!important;max-width:100%!important;flex:1 1 100%!important}}';
      document.head.appendChild(hs);
      var nIn = all.filter(function (x) { return x.a !== 0; }).length;
      var F0 = nIn >= 6 ? { av: ['В наявності'] } : {};
      var F = JSON.parse(JSON.stringify(F0)), sort = 'pop', shown = 24;
      function bk(x, f) {   // значення товару для фасету
        switch (f) {
          case 'av': return x.a === 0 ? 'Під замовлення' : 'В наявності';
          case 't': return x.t; case 'col': return x.col; case 'b': return x.b; case 'base': return x.base; case 'mat': return x.mat;
          case 'k': return !x.k ? '' : x.k === 1 ? '1 лампа' : x.k <= 3 ? '2–3 лампи' : x.k <= 6 ? '4–6 ламп' : '7 і більше';
          case 'm2': return !x.m2 ? '' : x.m2 <= 10 ? 'до 10 м²' : x.m2 <= 20 ? '10–20 м²' : x.m2 <= 35 ? '20–35 м²' : 'понад 35 м²';
          case 'ip': return x.ip >= 44 ? 'Для ванної та вулиці (IP44+)' : '';
          case 'kel': return !x.kel ? '' : x.kel <= 3000 ? 'Тепле (до 3000 K)' : 'Нейтральне (4000 K+)';
          case 'opt': return [x.dim ? 'Диммер' : '', x.rc ? 'Пульт' : '', x.ext ? 'Розкладний' : '', x.o ? 'Зі знижкою' : ''].filter(Boolean);
          case 'pr': return x.p <= 3000 ? 'до 3 000 ₴' : x.p <= 8000 ? '3 000 – 8 000 ₴' : x.p <= 20000 ? '8 000 – 20 000 ₴' : 'понад 20 000 ₴';
        }
        return '';
      }
      var FAC = [['av', 'Наявність'], ['t', 'Тип'], ['pr', 'Ціна'], ['col', 'Колір']].concat(light ? [['m2', 'Освітить площу'], ['base', 'Цоколь'], ['k', 'Кількість ламп'], ['kel', 'Світло'], ['ip', 'Захист від вологи']] : furn ? [['mat', 'Матеріал']] : []).concat([['opt', 'Особливості'], ['b', 'Бренд']]);
      var ORD = { av: ['В наявності', 'Під замовлення'], pr: ['до 3 000 ₴', '3 000 – 8 000 ₴', '8 000 – 20 000 ₴', 'понад 20 000 ₴'], m2: ['до 10 м²', '10–20 м²', '20–35 м²', 'понад 35 м²'], k: ['1 лампа', '2–3 лампи', '4–6 ламп', '7 і більше'] };
      function vals(x, f) { var v = bk(x, f); return Array.isArray(v) ? v : (v ? [v] : []); }
      function pass(x, skip) {
        for (var f in F) { if (f === skip || !F[f].length) continue; var v = vals(x, f); if (!F[f].some(function (a) { return v.indexOf(a) >= 0; })) return false; }
        return true;
      }
      function fmt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
      var m, L, R;
      function open() {
        if (!document.getElementById('npw-f-css')) {
          var st = el('style'); st.id = 'npw-f-css';
          st.textContent = '.npw-f{position:fixed;inset:0;z-index:2147482970;background:rgba(0,0,0,.5);display:flex;justify-content:flex-end}' +
            '.npw-f-b{width:100%;max-width:1100px;height:100%;background:#fff;display:flex;flex-direction:column;font-size:14px;color:#222}' +
            '.npw-f-h{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid #eee}.npw-f-h b{flex:1;font-size:18px}' +
            '.npw-f-h select{padding:8px;border:1px solid #ccc;border-radius:8px;font:inherit}.npw-f-x{border:0;background:none;font-size:28px;cursor:pointer;color:#888}' +
            '.npw-f-w{flex:1;display:flex;min-height:0}.npw-f-l{width:270px;overflow:auto;padding:10px 18px;border-right:1px solid #eee;box-sizing:border-box}' +
            '.npw-f-r{flex:1;overflow:auto;padding:14px 18px}.npw-f-l h4{margin:14px 0 6px;font-size:13px;letter-spacing:.05em;text-transform:uppercase;color:#9C8C5C}' +
            '.npw-f-l label{display:flex;gap:8px;align-items:center;padding:4px 0;cursor:pointer}.npw-f-l label span{flex:1}.npw-f-l label small{color:#999}' +
            '.npw-f-l input{accent-color:#1d1d1b;width:17px;height:17px}.npw-f-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px}' +
            '.npw-f-g a{display:block;border:1px solid #eee;border-radius:10px;padding:8px;color:#222;text-decoration:none;font-size:13px;line-height:1.3}' +
            '.npw-f-g img{width:100%;aspect-ratio:1;object-fit:contain;background:#fff;margin-bottom:6px}.npw-f-g b{display:block;font-size:16px;margin-top:4px;color:#1d1d1b}' +
            '.npw-f-g s{color:#999;font-size:12px;margin-left:6px}.npw-f-g small{display:block;color:#2e7d32;margin-top:3px}' +
            '.npw-f-more{display:block;margin:16px auto;padding:12px 22px;border:1px solid #1d1d1b;border-radius:8px;background:#fff;font:inherit;cursor:pointer}' +
            '.npw-f-mb{display:none}@media(max-width:760px){.npw-f-l{display:none;position:absolute;inset:57px 0 60px;width:auto;background:#fff;z-index:2;border:0}.npw-f-l.on{display:block}' +
            '.npw-f-mb{display:flex;gap:8px;padding:10px 14px;border-top:1px solid #eee}.npw-f-mb button{flex:1;padding:12px;border-radius:8px;font:inherit;font-weight:600;cursor:pointer;border:1px solid #1d1d1b;background:#fff}' +
            '.npw-f-mb button.k{background:#1d1d1b;color:#fff}.npw-f-g{grid-template-columns:repeat(2,1fr)}.npw-f-b{position:relative}}';
          document.head.appendChild(st);
        }
        m = el('div', 'npw-f');
        m.innerHTML = '<div class="npw-f-b"><div class="npw-f-h"><b>Фільтри</b><select><option value="pop">Спершу популярні</option><option value="pa">Спершу дешевші</option><option value="pd">Спершу дорожчі</option></select><button type="button" class="npw-f-x" aria-label="Закрити">×</button></div>' +
          '<div class="npw-f-w"><div class="npw-f-l"></div><div class="npw-f-r"></div></div><div class="npw-f-mb"><button type="button" class="fl">Фільтри</button><button type="button" class="k">Показати</button></div></div>';
        L = m.querySelector('.npw-f-l'); R = m.querySelector('.npw-f-r');
        m.querySelector('select').value = sort;
        m.querySelector('select').onchange = function () { sort = this.value; shown = 24; draw(); };
        m.addEventListener('click', function (e) { if (e.target === m || e.target.closest('.npw-f-x')) m.remove(); });
        m.querySelector('.fl').onclick = function () { L.classList.toggle('on'); };
        m.querySelector('.k').onclick = function () { L.classList.remove('on'); R.scrollTop = 0; };
        document.body.appendChild(m); draw();
      }
      function draw() {
        var html = '';
        FAC.forEach(function (fc) {
          var f = fc[0], cnt = {};
          all.forEach(function (x) { if (!pass(x, f)) return; vals(x, f).forEach(function (v) { cnt[v] = (cnt[v] || 0) + 1; }); });
          var keys = Object.keys(cnt); if (keys.length < 2 && !(F[f] || []).length) return;
          keys.sort(function (a, b) { var o = ORD[f]; return o ? o.indexOf(a) - o.indexOf(b) : cnt[b] - cnt[a]; });
          html += '<h4>' + fc[1] + '</h4>' + keys.slice(0, f === 'b' || f === 't' ? 30 : 15).map(function (k) {
            var on = (F[f] || []).indexOf(k) >= 0;
            return '<label><input type="checkbox" data-f="' + f + '" value="' + k.replace(/"/g, '&quot;') + '"' + (on ? ' checked' : '') + '><span>' + k + '</span><small>' + cnt[k] + '</small></label>';
          }).join('');
        });
        var nz = {}; Object.keys(F).forEach(function (f) { if (F[f].length) nz[f] = F[f]; });
        if (JSON.stringify(nz) !== JSON.stringify(F0)) html = '<button type="button" class="npw-f-reset" style="margin:6px 0;border:0;background:none;color:#9C8C5C;text-decoration:underline;cursor:pointer;font:inherit;padding:0">Скинути всі фільтри</button>' + html;
        L.innerHTML = html;
        L.querySelectorAll('input[data-f]').forEach(function (i) {
          i.onchange = function () { var f = i.getAttribute('data-f'); F[f] = F[f] || []; if (i.checked) F[f].push(i.value); else F[f] = F[f].filter(function (v) { return v !== i.value; }); shown = 24; draw(); };
        });
        var rs = L.querySelector('.npw-f-reset'); if (rs) rs.onclick = function () { F = JSON.parse(JSON.stringify(F0)); shown = 24; draw(); };
        var res = all.filter(function (x) { return pass(x); });
        res.sort(function (a, b) { return sort === 'pa' ? a.p - b.p : sort === 'pd' ? b.p - a.p : (b.q - a.q) || (a.p - b.p); });
        m.querySelector('.k').textContent = 'Показати ' + res.length;
        R.innerHTML = '<div style="margin:0 0 12px;color:#777">Знайдено <b style="color:#1d1d1b">' + res.length + '</b> ' + (F.av && F.av.length === 1 && F.av[0] === 'В наявності' ? 'товарів у наявності' : 'товарів') + ' · безкоштовна доставка</div>' +
          (res.length ? '<div class="npw-f-g">' + res.slice(0, shown).map(function (x) {
            return '<a href="' + x.u + '"><img loading="lazy" src="' + x.i.replace('/market/big/', '/market/small/') + '" alt=""><span>' + x.n.replace(/</g, '') + '</span><b>' + fmt(x.p) + ' ₴' + (x.o ? '<s>' + fmt(x.o) + ' ₴</s>' : '') + '</b>' +
              (x.a === 0 ? '<small style="color:#777">Під замовлення · ' + term(x.b) + '</small></a>' : '<small>✓ Отримаєте ' + npwDeliveryDate(x.b) + '</small></a>');
          }).join('') + '</div>' + (res.length > shown ? '<button type="button" class="npw-f-more">Показати ще ' + Math.min(24, res.length - shown) + '</button>' : '')
            : '<p>Нічого не знайдено. <a href="#" class="npw-f-r0" style="color:#9C8C5C">Скинути фільтри</a> або <a href="#pidbir" style="color:#9C8C5C">попросіть дизайнера підібрати</a>.</p>');
        var mo = R.querySelector('.npw-f-more'); if (mo) mo.onclick = function () { shown += 24; draw(); };
        var r0 = R.querySelector('.npw-f-r0'); if (r0) r0.onclick = function (e) { e.preventDefault(); F = {}; draw(); };
      }
    }).catch(function () {});
  }

  /* ---------- DoctorDeco: «Затишок під ключ» — готові комплекти для кімнати під бюджет (дані: np/deco_rooms.json) ---------- */
  function npwRoomSet(room) {
    if (!document.getElementById('npw-rs-css')) {
      var st = el('style'); st.id = 'npw-rs-css';
      st.textContent = '.npw-rs{position:fixed;inset:0;z-index:2147482980;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:10px}' +
        '.npw-rs-b{position:relative;width:100%;max-width:860px;max-height:94vh;overflow:auto;background:#fff;color:#222;border-radius:14px;padding:22px 20px 0;font-size:15px;line-height:1.4;box-sizing:border-box}' +
        '.npw-rs-x{position:absolute;top:10px;right:12px;border:0;background:none;font-size:28px;line-height:1;cursor:pointer;color:#888}' +
        '.npw-rs h3{margin:0 30px 4px 0;font-size:22px;color:#1d1d1b}.npw-rs .s{margin:0 0 14px;color:#777;font-size:14px}' +
        '.npw-rs-rooms,.npw-rs-tiers{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}' +
        '.npw-rs-rooms button,.npw-rs-tiers button{flex:1;min-width:120px;padding:11px 10px;border:1px solid #ddd;border-radius:10px;background:#faf7f1;font:inherit;cursor:pointer;color:#1d1d1b;line-height:1.25}' +
        '.npw-rs-tiers button small{display:block;color:#9C8C5C;font-size:13px;margin-top:2px}' +
        '.npw-rs-rooms button.on,.npw-rs-tiers button.on{background:#1d1d1b;color:#fff;border-color:#1d1d1b}.npw-rs-tiers button.on small{color:#C5B584}' +
        '.npw-rs-l{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}@media(max-width:640px){.npw-rs-l{grid-template-columns:repeat(2,1fr)}}' +
        '.npw-rs-c{border:1px solid #eee;border-radius:10px;padding:8px;display:flex;flex-direction:column;font-size:13px;position:relative}' +
        '.npw-rs-c.off{opacity:.45}.npw-rs-c em{font-style:normal;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#9C8C5C;margin-bottom:4px}' +
        '.npw-rs-c a{color:#222;text-decoration:none}.npw-rs-c img{width:100%;aspect-ratio:1;object-fit:contain;background:#fff}' +
        '.npw-rs-c b{display:block;font-size:15px;margin:4px 0 6px;color:#1d1d1b}.npw-rs-c .bt{display:flex;gap:6px;margin-top:auto}' +
        '.npw-rs-c .bt button{flex:1;padding:7px 4px;border:1px solid #ddd;border-radius:7px;background:#fff;font:inherit;font-size:12px;cursor:pointer;color:#1d1d1b}' +
        '.npw-rs-f{position:sticky;bottom:0;background:#fff;border-top:1px solid #eee;margin:14px -20px 0;padding:12px 20px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}' +
        '.npw-rs-f .t{flex:1;min-width:180px}.npw-rs-f .t b{font-size:22px;color:#1d1d1b}.npw-rs-f .t small{display:block;color:#777}' +
        '.npw-rs-go{padding:13px 20px;border:0;border-radius:8px;background:#1d1d1b;color:#fff;font:inherit;font-weight:700;cursor:pointer}' +
        '.npw-rs-sv{padding:13px 14px;border:1px solid #ccc;border-radius:8px;background:#fff;font:inherit;cursor:pointer;color:#1d1d1b}' +
        '.npw-rs-hl{border:0;background:none;color:#9C8C5C;text-decoration:underline;font:inherit;cursor:pointer;padding:0}';
      document.head.appendChild(st);
    }
    var D = null, R = room || 'liv', T = 1, pick = {}, off = {};
    var SAVE = 'npw_rs_saved';
    try { var sv = JSON.parse(localStorage.getItem(SAVE) || 'null'); if (sv && !room) { R = sv.r; T = sv.t; pick = sv.p || {}; off = sv.o || {}; } } catch (e) {}
    var m = el('div', 'npw-rs');
    m.innerHTML = '<div class="npw-rs-b"><button type="button" class="npw-rs-x" aria-label="Закрити">×</button><div class="npw-rs-c0"><p class="s">Збираємо комплекти…</p></div></div>';
    var C = m.querySelector('.npw-rs-c0');
    m.addEventListener('click', function (e) { if (e.target === m || e.target.closest('.npw-rs-x')) m.remove(); });
    document.body.appendChild(m);
    fetch(NPW_BASE + 'deco_rooms.json?h=' + Math.floor(Date.now() / 3600000)).then(function (r) { return r.json(); }).then(function (j) { D = j; draw(); })
      .catch(function () { C.innerHTML = '<p class="s">Не вдалося завантажити. Спробуйте пізніше.</p>'; });
    function fmt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
    function I(id) { return D._items[id]; }
    function key(s) { return R + T + s.k; }
    function cur(s) {   // обраний товар слоту: вручну або за кольором головного світильника
      var list = s.t[T]; if (!list || !list.length) return null;
      if (pick[key(s)] != null && list.indexOf(pick[key(s)]) >= 0) return pick[key(s)];
      var main = D[R].slots[0], mc = main && main !== s ? (I(cur(main)) || {}).col : '';
      if (mc) { for (var i = 0; i < list.length; i++) if (I(list[i]).col === mc) return list[i]; }
      return list[0];
    }
    function isOff(s) { var k = key(s); return off[k] != null ? off[k] : !!s.off; }
    function total(t) {
      var keepT = T; T = t; var sum = 0;
      D[R].slots.forEach(function (s) { var id = cur(s); if (id && !isOff(s)) sum += I(id).p * s.qty; });
      T = keepT; return sum;
    }
    function draw() {
      var rooms = Object.keys(D).filter(function (k) { return k[0] !== '_'; });
      var names = ['Економ', 'Оптимум', 'Преміум'];
      C.innerHTML = '<h3>Затишок під ключ</h3><p class="s">Готовий комплект для кімнати з наявності: світло, меблі й декор уже підібрані за стилем. Замініть будь-яку річ одним натиском.</p>' +
        '<div class="npw-rs-rooms">' + rooms.map(function (k) { return '<button type="button" data-r="' + k + '"' + (k === R ? ' class="on"' : '') + '>' + D[k].n + '</button>'; }).join('') + '</div>' +
        '<div class="npw-rs-tiers">' + names.map(function (n, i) { return '<button type="button" data-t="' + i + '"' + (i === T ? ' class="on"' : '') + '>' + n + '<small>' + fmt(total(i)) + ' ₴</small></button>'; }).join('') + '</div>' +
        '<div class="npw-rs-l"></div>';
      var L = C.querySelector('.npw-rs-l'), sum = 0, cnt = 0;
      D[R].slots.forEach(function (s) {
        var id = cur(s); if (!id) return; var x = I(id), o = isOff(s);
        if (!o) { sum += x.p * s.qty; cnt += s.qty; }
        var c = el('div', 'npw-rs-c' + (o ? ' off' : ''));
        c.innerHTML = '<em>' + s.n + (s.qty > 1 ? ' × ' + s.qty : '') + '</em><a href="' + x.u + '" target="_blank" rel="noopener"><img loading="lazy" src="' + x.i.replace('/market/big/', '/market/small/') + '" alt=""><span></span></a><b>' + fmt(x.p * s.qty) + ' ₴</b>' +
          '<div class="bt">' + (o ? '<button type="button" data-a="on">+ Додати</button>' : (s.t[T].length > 1 ? '<button type="button" data-a="next">Інший варіант</button>' : '') + '<button type="button" data-a="off">Прибрати</button>') + '</div>';
        c.querySelector('span').textContent = x.n;
        c.querySelectorAll('[data-a]').forEach(function (b) {
          b.onclick = function () {
            var a = b.getAttribute('data-a'), k = key(s);
            if (a === 'next') { var l = s.t[T]; pick[k] = l[(l.indexOf(id) + 1) % l.length]; }
            else off[k] = a === 'off';
            draw();
          };
        });
        L.appendChild(c);
      });
      var f = el('div', 'npw-rs-f');
      f.innerHTML = '<div class="t"><b>' + fmt(sum) + ' ₴</b><small>' + cnt + ' товарів' + (monoOn() ? ' · або ' + fmt(Math.ceil(sum / 6)) + ' ₴/міс × 6 без переплат' : '') + ' · безкоштовна доставка</small>' +
        '<button type="button" class="npw-rs-hl">Хочу, щоб дизайнер підібрав під мою кімнату</button></div>' +
        '<button type="button" class="npw-rs-sv">Зберегти</button><button type="button" class="npw-rs-go">Додати все в кошик</button>';
      C.appendChild(f);
      C.querySelectorAll('[data-r]').forEach(function (b) { b.onclick = function () { R = b.getAttribute('data-r'); draw(); }; });
      C.querySelectorAll('[data-t]').forEach(function (b) { b.onclick = function () { T = +b.getAttribute('data-t'); draw(); }; });
      f.querySelector('.npw-rs-sv').onclick = function () {
        try { localStorage.setItem(SAVE, JSON.stringify({ r: R, t: T, p: pick, o: off })); } catch (e) {}
        this.textContent = '✓ Збережено'; };
      f.querySelector('.npw-rs-hl').onclick = function () {
        var ls = D[R].slots.filter(function (s) { return cur(s) && !isOff(s); }).map(function (s) { return I(cur(s)).n; });
        m.remove(); npwLead('pidbir', 'Комплект «' + D[R].n + '», ' + names[T] + ', ~' + fmt(sum) + ' ₴: ' + ls.join('; ') + '. Хочу підбір під мою кімнату.');
      };
      f.querySelector('.npw-rs-go').onclick = function () {
        var btn = this, ids = [];
        D[R].slots.forEach(function (s) { var id = cur(s); if (id && !isOff(s)) for (var q = 0; q < s.qty; q++) ids.push(id); });
        var $ = window.jQuery, rt = window.routes;
        if (!$ || !rt || !rt.reloadGoodOrder) { location.href = I(ids[0]).u; return; }
        btn.disabled = true; btn.textContent = 'Додаємо…';
        var lang = document.documentElement.lang || 'uk';
        (function next(i) {
          if (i >= ids.length) {
            $.post(rt.reloadTopCart, {}, function () {}).always(function () { location.href = (/^\/ru(\/|$)/.test(location.pathname) ? '/ru' : '/uk') + '/cart'; });
            return;
          }
          $.ajax({ type: 'POST', url: rt.reloadGoodOrder, data: { good_id: ids[i], lang: lang } }).always(function () { btn.textContent = 'Додаємо ' + (i + 1) + '/' + ids.length; next(i + 1); });
        })(0);
      };
    }
  }
  function initDecoRooms() {
    if (!/doctordeco/.test(location.hostname) || window.__npwRs) return;
    window.__npwRs = true; window.npwRoomSet = npwRoomSet;
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href*="#komplekt"], [data-npw-rs]');
      if (!a) return; e.preventDefault();
      npwRoomSet(a.getAttribute('data-npw-rs') || ((a.getAttribute('href') || '').match(/#komplekt-(\w+)/) || [])[1]);
    }, true);
    var h = location.hash.match(/^#komplekt(?:-(\w+))?/); if (h) setTimeout(function () { npwRoomSet(h[1]); }, 600);
    // головна: «Що облаштовуємо?»
    var sl = document.querySelector('.main-slider');
    if (sl && /^\/(uk|ru)?\/?$/.test(location.pathname) && !document.querySelector('.npw-rs-home')) {
      var box = el('div', 'npw-rs-home container');
      box.setAttribute('style', 'margin:56px auto 40px;padding:0 15px;box-sizing:border-box;color:#1d1d1b');
      var T2 = [['liv', 'liv', 'Вітальня'], ['bed', 'bed', 'Спальня'], ['', 'bulb', 'Світло']];
      var B3 = [['truck', 'Безкоштовна доставка', 'по всій Україні'], ['cal', 'Точна дата', 'одразу на сторінці товару'], ['ret', '14 днів на повернення', 'товари зі складу']];
      var IC = {
        truck: '<path d="M4 12h24v20H4zM28 20h9l7 7v5h-16z"/><circle cx="12" cy="35" r="3.5" stroke="#C5B584"/><circle cx="36" cy="35" r="3.5" stroke="#C5B584"/>',
        cal: '<rect x="6" y="10" width="36" height="32"/><path d="M6 19h36M15 5v9M33 5v9"/><path d="M18 30l4 4 8-8" stroke="#C5B584"/>',
        ret: '<path d="M10 20a15 15 0 1 1 1 13"/><path d="M10 10v10h10"/><path d="M24 17v8l5 3" stroke="#C5B584"/>'
      };
      function ic(k) { return '<svg width="30" height="30" viewBox="0 0 48 48" fill="none" stroke="#1d1d1b" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + IC[k] + '</svg>'; }
      box.innerHTML = '<span class="npw-ey">Doctor Deco · підбір під ключ</span>' +
        '<div style="font-size:28px;line-height:1.2;font-weight:400;margin:0 0 12px">Вам не треба розбиратися<br>в меблях і світлі</div>' +
        '<div style="font-size:15px;line-height:1.55;color:#555;max-width:640px;margin:0 0 26px">Оберіть кімнату — покажемо готовий комплект світла, меблів і декору з наявності під ваш бюджет. Не впевнені — дизайнер підбере безкоштовно.</div>' +
        '<div class="npw-rs-t" style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:0 0 30px">' +
        T2.map(function (t) {
          return '<button type="button" ' + (t[0] ? 'data-npw-rs="' + t[0] + '"' : 'data-npw-lq') + ' style="display:flex;flex-direction:column;align-items:center;gap:14px;padding:26px 6px 20px;border:1px solid #e4ded1;background:#fff;font:inherit;font-size:12px;letter-spacing:.2em;text-transform:uppercase;color:#1d1d1b;cursor:pointer;transition:border-color .2s">' +
            '<span style="line-height:0">' + NPW_ICO(t[1], 46) + '</span>' + t[2] + '</button>';
        }).join('') + '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:14px;padding:22px 0 0;border-top:1px solid #e4ded1">' +
        B3.map(function (x) { return '<div style="display:flex;flex-direction:column;gap:8px;font-size:13px;line-height:1.35"><span style="line-height:0">' + ic(x[0]) + '</span><span>' + x[1] + '<br><span style="color:#888">' + x[2] + '</span></span></div>'; }).join('') + '</div>';
      var hs = el('style'); hs.textContent = '.npw-rs-t button:hover{border-color:#C5B584!important}@media(min-width:768px){.npw-rs-home>div:first-of-type{font-size:36px!important}}';
      box.appendChild(hs);
      var anchor = sl.closest('.main-block') || sl.closest('section') || sl; anchor.parentNode.insertBefore(box, anchor.nextSibling);  // поза слайдером, щоб не заважати свайпу
    }
  }

  /* ---------- DoctorDeco: лампочки й комплектуючі — в кінець списку (самостійні товари першими) ---------- */
  var NPW_ACC_RE = /^(компонент|комплектуюч|світлодіодна лампа|лампа (?!настіл)|лампочк|led[- ]лампа|драйвер|трансформатор|блок живлення|з'?єднувач|конектор|коннектор|профіль|кріплення|заглушка|аксесуар|плафон|абажур|пульт|датчик|кабель|шнур|компонент)|світлодіодна лампа|трекової системи|магнітної системи|лампа e\d|лампа gu|лампа g\d/i;
  function initDecoAccLast() {
    if (!/doctordeco/.test(location.hostname)) return;
    function sortList() {
      document.querySelectorAll('.goods-tile-block .top-goods').forEach(function (box) {
        var items = [].slice.call(box.children).filter(function (x) { return x.classList && x.classList.contains('js__good_tile'); });
        var acc = items.filter(function (x) {
          var img = x.querySelector('img[alt]'); var n = (img ? img.getAttribute('alt') : x.textContent || '').trim();
          return NPW_ACC_RE.test(n);
        });
        if (!acc.length || acc.length === items.length) return;
        if (acc.every(function (x, i) { return x === items[items.length - acc.length + i]; })) return;  // вже в кінці
        acc.forEach(function (x) { box.appendChild(x); });
      });
    }
    sortList();
    var lst = document.querySelector('.js__goods_list') || document.querySelector('.goods-tile-block');
    if (lst && window.MutationObserver) {
      var t; new MutationObserver(function () { clearTimeout(t); t = setTimeout(sortList, 150); }).observe(lst, { childList: true, subtree: true });
    }
  }

  /* ---------- DoctorDeco: квіз «Підбір світла за 30 секунд» (дані: np/deco_lights.json, make_light_quiz.py) ---------- */
  function npwLightQuiz() {
    var ua = !/\/ru\//.test(location.pathname);
    if (!document.getElementById('npw-lq-css')) {
      var st = el('style'); st.id = 'npw-lq-css';
      st.textContent = '.npw-lq{position:fixed;inset:0;z-index:2147482990;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:10px}' +
        '.npw-lq-b{position:relative;width:100%;max-width:720px;max-height:94vh;overflow:auto;background:#fff;color:#222;border-radius:14px;padding:24px 22px;font-size:15px;line-height:1.45;box-sizing:border-box;font-family:Onest,inherit}' +
        '.npw-lq-x{position:absolute;top:10px;right:12px;border:0;background:none;font-size:28px;line-height:1;cursor:pointer;color:#888}' +
        '.npw-lq-pg{height:4px;background:#eee;border-radius:2px;margin:0 30px 18px 0}.npw-lq-pg i{display:block;height:100%;background:#C5B584;border-radius:2px;transition:width .3s}' +
        '.npw-lq h3{margin:0 0 4px;font-size:21px;color:#1d1d1b}.npw-lq p.s{margin:0 0 16px;color:#777;font-size:14px}' +
        '.npw-lq-o{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}' +
        '.npw-lq-o button{padding:14px 10px;border:1px solid #ddd;border-radius:10px;background:#faf7f1;font:inherit;font-size:15px;cursor:pointer;color:#1d1d1b;text-align:center}' +
        '.npw-lq-o button span{display:block;line-height:0;margin-bottom:6px}' +
        '@media (hover:hover){.npw-lq-o button:hover{border-color:#C5B584;background:#f3ecdc}}' +
        '.npw-lq-r{display:flex;align-items:center;gap:14px;margin:8px 0 18px}.npw-lq-r input{flex:1;accent-color:#C5B584}.npw-lq-r b{min-width:70px;font-size:22px}' +
        '.npw-lq-go{width:100%;padding:13px;border:0;border-radius:8px;background:#1d1d1b;color:#fff;font:inherit;font-weight:700;font-size:16px;cursor:pointer;margin-top:6px}' +
        '.npw-lq-sum{background:#faf7f1;border:1px solid #e3dccd;border-radius:10px;padding:14px 16px;margin:0 0 16px}.npw-lq-sum b{color:#1d1d1b}' +
        '.npw-lq-h{font-weight:700;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#9C8C5C;margin:14px 0 8px}' +
        '.npw-lq-g{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}@media(max-width:560px){.npw-lq-g{grid-template-columns:repeat(2,1fr)}}' +
        '.npw-lq-g a{display:block;border:1px solid #eee;border-radius:10px;padding:8px;color:#222;text-decoration:none;font-size:13px;line-height:1.3}' +
        '.npw-lq-g img{width:100%;aspect-ratio:1;object-fit:contain;background:#fff;margin-bottom:6px}.npw-lq-g a b{display:block;font-size:15px;margin-top:4px;color:#1d1d1b}' +
        '.npw-lq-g small{display:block;color:#9C8C5C;margin-top:2px}.npw-lq-back{border:0;background:none;color:#777;font:inherit;cursor:pointer;padding:0;margin-top:12px;text-decoration:underline}';
      document.head.appendChild(st);
    }
    var ROOMS = [
      ['liv', NPW_ICO('liv', 34), 'Вітальня', 150, ['lyustra', 'stel'], ['bra', 'torsher']],
      ['bed', NPW_ICO('bed', 34), 'Спальня', 120, ['lyustra', 'stel'], ['bra', 'nastil']],
      ['kit', NPW_ICO('kit', 34), 'Кухня', 250, ['lyustra', 'tochk'], ['stel', 'bra']],
      ['kid', NPW_ICO('kid', 34), 'Дитяча', 200, ['stel', 'lyustra'], ['nastil', 'bra']],
      ['bath', NPW_ICO('bath', 34), 'Ванна', 200, ['stel', 'tochk', 'bra'], []],
      ['hall', NPW_ICO('hall', 34), 'Коридор', 100, ['stel', 'tochk'], ['bra']],
      ['off', NPW_ICO('off', 34), 'Кабінет', 300, ['stel', 'lyustra'], ['nastil', 'torsher']],
      ['out', NPW_ICO('out', 34), 'Вулиця / тераса', 0, ['vul'], []]
    ];
    var A = { room: null, area: 16, h: 1, budget: 0, col: '' }, data = null, step = 0;
    var m = el('div', 'npw-lq');
    m.innerHTML = '<div class="npw-lq-b"><button type="button" class="npw-lq-x" aria-label="Закрити">×</button><div class="npw-lq-pg"><i></i></div><div class="npw-lq-c"></div></div>';
    var C = m.querySelector('.npw-lq-c');
    m.addEventListener('click', function (e) { if (e.target === m || e.target.closest('.npw-lq-x')) m.remove(); });
    document.body.appendChild(m);
    fetch(NPW_BASE + 'deco_lights.json?h=' + Math.floor(Date.now() / 3600000)).then(function (r) { return r.json(); })
      .then(function (j) { data = (j && j.d) || []; if (step === 5) result(); }).catch(function () { data = []; });
    function pg(n) { m.querySelector('.npw-lq-pg i').style.width = (n * 20) + '%'; }
    function opts(title, sub, list, cb) {
      C.innerHTML = '<h3></h3><p class="s"></p><div class="npw-lq-o"></div>';
      C.querySelector('h3').textContent = title; C.querySelector('.s').textContent = sub;
      list.forEach(function (o) {
        var b = el('button'); b.type = 'button'; b.innerHTML = (o[0] ? '<span>' + o[0] + '</span>' : '') + o[1];
        b.onclick = function () { cb(o[2]); }; C.querySelector('.npw-lq-o').appendChild(b);
      });
    }
    function s1() {
      step = 1; pg(1);
      opts('Для якої кімнати світло?', 'Підберемо світильники з наявності й порахуємо, скільки світла потрібно', ROOMS.map(function (r) { return [r[1], r[2], r]; }),
        function (r) { A.room = r; r[0] === 'out' ? s4() : s2(); });
    }
    function s2() {
      step = 2; pg(2);
      C.innerHTML = '<h3>Яка площа кімнати?</h3><p class="s">Приблизно — можна посунути повзунок</p>' +
        '<div class="npw-lq-r"><input type="range" min="3" max="80" step="1"><b></b></div>' +
        '<h3 style="font-size:17px">Висота стелі</h3><div class="npw-lq-o" style="margin-top:8px"></div>';
      var r = C.querySelector('input'), o = C.querySelector('b'); r.value = A.area;
      function upd() { A.area = +r.value; o.textContent = r.value + ' м²'; } r.oninput = upd; upd();
      [['до 2,7 м', 1], ['2,7–3 м', 1.15], ['понад 3 м', 1.3]].forEach(function (h) {
        var b = el('button'); b.type = 'button'; b.textContent = h[0]; b.onclick = function () { A.h = h[1]; s4(); };
        C.querySelector('.npw-lq-o').appendChild(b);
      });
    }
    function s4() {
      step = 3; pg(3);
      opts('Бюджет на основний світильник?', 'Покажемо варіанти в цих межах', [['', 'до 3 000 ₴', 3000], ['', '3 000 – 8 000 ₴', 8000], ['', '8 000 – 20 000 ₴', 20000], ['', 'понад 20 000 ₴', 1e9], ['', 'Не важливо', 0]],
        function (v) { A.budget = v; s5(); });
    }
    function s5() {
      step = 4; pg(4);
      var sw = function (c) { return '<i style="display:inline-block;width:26px;height:26px;border-radius:50%;border:1px solid #ccc;background:' + c + '"></i>'; };
      opts('Який колір під ваш інтер\'єр?', 'Покажемо спершу світильники цього кольору', [[sw('#1d1d1b'), 'Чорний', 'black'], [sw('#fff'), 'Білий', 'white'], [sw('linear-gradient(135deg,#C5B584,#9C8C5C)'), 'Золото / латунь', 'gold'], [sw('linear-gradient(135deg,#b08a5a,#7a5a36)'), 'Дерево', 'wood'], [sw('linear-gradient(135deg,#ddd,#999)'), 'Хром / сірий', 'chrome'], ['', 'Не важливо', '']],
        function (v) { A.col = v; step = 5; pg(5); data ? result() : (C.innerHTML = '<p class="s">Підбираємо…</p>'); });
    }
    function est(x) { return x.lm || { lyustra: 2400, stel: 1600, tochk: 400, bra: 450, torsher: 800, nastil: 450, vul: 600 }[x.t] || 500; }
    function fmt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
    function result() {
      var R = A.room, out = R[0] === 'out', need = out ? 0 : Math.round(R[3] * A.area * A.h / 50) * 50;
      var lo = A.budget === 8000 ? 3000 : A.budget === 20000 ? 8000 : A.budget === 1e9 ? 20000 : 0, hi = A.budget || 1e9;
      function pool(types, l, h) {
        return data.filter(function (x) { return types.indexOf(x.t) >= 0 && x.p >= l && x.p <= h && (R[0] !== 'bath' || x.w); });
      }
      var main = pool(R[4], lo, hi);
      if (main.length < 3) main = pool(R[4], 0, hi);
      if (main.length < 3) main = pool(R[4], 0, 1e9);
      function cm(x) { return !A.col ? 0 : (x.c === A.col || (A.col === 'chrome' && x.c === 'grey')) ? 0 : 1; }
      main.sort(function (a, b) {
        if (cm(a) !== cm(b)) return cm(a) - cm(b);
        if (!need) return b.q - a.q;
        var fa = Math.abs(1 - Math.min(est(a) / need, 1.4)), fb = Math.abs(1 - Math.min(est(b) / need, 1.4));
        return (fa - fb) || (b.q - a.q);
      });
      // різноманітність: не більше одного світильника з однієї серії
      var seen = {}, pick = [];
      main.forEach(function (x) { var k = x.n.split(' ').slice(0, 3).join(' ').toLowerCase(); if (pick.length < 6 && !seen[k]) { seen[k] = 1; pick.push(x); } });
      var acc = [];
      if (R[5].length) {
        var ap = pool(R[5], 0, Math.max(hi * 0.6, 3000)); ap.sort(function (a, b) { return (cm(a) - cm(b)) || (b.q - a.q); });
        var per = {}; ap.forEach(function (x) { if (acc.length < 3 && (per[x.t] || 0) < 2) { per[x.t] = (per[x.t] || 0) + 1; acc.push(x); } });
      }
      var spots = 0;
      if (need && pick[0] && pick[0].lm && pick[0].lm < need * 0.8) spots = Math.ceil((need - est(pick[0])) / 400);
      var sum = out ? 'Для вулиці підібрали світильники з наявності. Розрахунок освітлення ділянки зробить дизайнер — безкоштовно.'
        : 'Для кімнати <b>' + A.area + ' м²</b> (' + R[2].toLowerCase() + ') потрібно близько <b>' + fmt(need) + ' лм</b> — це приблизно <b>' + Math.max(1, Math.round(need / 800)) + ' LED-ламп по 9 Вт</b>.' +
          (spots ? '<br>Порада: основний світильник + <b>' + spots + ' точкових</b> або бра, щоб світла вистачило в кутах.' : (A.area > 18 ? '<br>Для такої площі краще поєднати основний світильник із точковими чи бра — світло буде рівним по всій кімнаті.' : '<br>Основний світильник + бра чи торшер — і світла вистачить, і буде затишно.'));
      function card(x, mainc) {
        var cov = need && mainc && x.lm ? Math.min(100, Math.round(x.lm / need * 100)) : 0;
        return '<a href="' + x.u + '"><img loading="lazy" src="' + x.i + '" alt=""><span>' + x.n.replace(/</g, '') + '</span><b>' + fmt(x.p) + ' ₴</b>' +
          (cov ? '<small>≈ ' + cov + '% потрібного світла</small>' : '<small>В наявності</small>') + '</a>';
      }
      C.innerHTML = '<h3>Ваш підбір світла</h3><div class="npw-lq-sum">' + sum + '</div>' +
        (pick.length ? '<div class="npw-lq-h">Основне світло</div><div class="npw-lq-g">' + pick.map(function (x, i) { return card(x, 1).replace('<a ', i > 2 ? '<a style="display:none" data-more="1" ' : '<a '); }).join('') + '</div>' +
          (pick.length > 3 ? '<button type="button" class="npw-lq-back npw-lq-more" style="display:block;margin:8px auto 0">Показати ще ' + (pick.length - 3) + '</button>' : '') : '') +
        (acc.length ? '<div class="npw-lq-h">Додаткове світло</div><div class="npw-lq-g">' + acc.map(function (x) { return card(x, 0); }).join('') + '</div>' : '') +
        '<button type="button" class="npw-lq-go">Точний розрахунок від дизайнера — безкоштовно</button>' +
        '<button type="button" class="npw-lq-back">Пройти ще раз</button>';
      C.querySelector('.npw-lq-go').onclick = function () {
        m.remove();
        npwLead('pidbir', 'Підбір світла: ' + R[2] + (out ? '' : ', ' + A.area + ' м², стеля ' + (A.h === 1 ? 'до 2,7' : A.h === 1.15 ? '2,7–3' : 'понад 3') + ' м, потрібно ~' + fmt(need) + ' лм') +
          (A.budget ? ', бюджет до ' + (A.budget === 1e9 ? 'понад 20 000' : fmt(A.budget)) + ' ₴' : '') + (A.col ? ', колір: ' + A.col : ''));
      };
      var mb = C.querySelector('.npw-lq-more'); if (mb) mb.onclick = function () { C.querySelectorAll('[data-more]').forEach(function (a) { a.style.display = 'block'; }); mb.remove(); };
      C.querySelectorAll('.npw-lq-back:not(.npw-lq-more)')[0].onclick = s1;
    }
    s1();
  }
  /* ---------- «Підбір подарунка» на обох сайтах: кому + бюджет → товари в наявності (docs/np/gifts.json, make_gifts.py) ----------
   * Відкривається з банера №2 слайдера, за посиланням #podarunok або window.npwGiftQuiz() */
  var NPW_CERT = { s: '', d: 'https://doctordeco.com.ua/uk/podarunkovi-sertifikati' };   // сторінки категорії «Подарункові сертифікати» (заповнюються після імпорту)
  /* Найближче свято для підбору подарунка й банера (дати 2027; щороку переглядати) */
  function npwOccasion(ua) {
    var T = function (u, r) { return ua ? u : r; }, now = new Date(), y = now.getFullYear();
    function nth(m, wd, n) { var d = new Date(y, m, 1); var c = 0; while (true) { if (d.getDay() === wd && ++c === n) return d; d.setDate(d.getDate() + 1); } }
    var L = [
      [new Date(y, 0, 7), T('Різдво за старим стилем', 'Рождество по старому стилю'), T('Різдва', 'Рождества')],
      [new Date(y, 1, 14), T('День закоханих', 'День влюблённых'), T('Дня закоханих', 'Дня влюблённых')],
      [new Date(y, 2, 8), T('8 Березня', '8 Марта'), T('8 Березня', '8 Марта')],
      [nth(4, 0, 2), T('День матері', 'День матери'), T('Дня матері', 'Дня матери')],
      [nth(5, 0, 3), T('День батька', 'День отца'), T('Дня батька', 'Дня отца')],
      [new Date(y, 9, 1), T('День захисників і захисниць', 'День защитников и защитниц'), T('Дня захисників', 'Дня защитников')],
      [new Date(y, 11, 6), T('День святого Миколая', 'День святого Николая'), T('Миколая', 'Николая')],
      [new Date(y, 11, 25), T('Різдво', 'Рождество'), T('Різдва', 'Рождества')],
      [new Date(y, 11, 31), T('Новий рік', 'Новый год'), T('Нового року', 'Нового года')]
    ];
    var today = new Date(y, now.getMonth(), now.getDate()), best = null;
    L.forEach(function (o) { var d = Math.round((o[0] - today) / 864e5); if (d >= 0 && d <= 30 && (!best || d < best.days)) best = { name: o[1], gen: o[2], days: d }; });
    return best;
  }
  function npwGiftQuiz() {
    if (document.querySelector('.npw-gq')) return;
    var deco = /doctordeco/.test(location.hostname), site = deco ? 'd' : 's';
    var ua = !/^\/ru(\/|$)/.test(location.pathname), L = ua ? '/uk' : '/ru';
    var T = function (u, r) { return ua ? u : r; };
    if (!document.getElementById('npw-gq-css')) {
      var st = el('style'); st.id = 'npw-gq-css';
      st.textContent = '.npw-gq{position:fixed;inset:0;z-index:2147482990;background:rgba(0,5,13,.6);display:flex;align-items:center;justify-content:center;padding:10px}' +
        '.npw-gq-b{position:relative;width:100%;max-width:760px;max-height:94vh;overflow:auto;background:#fff;color:#222;border-radius:14px;padding:26px 22px;font:15px/1.45 Onest,Arial,sans-serif;box-sizing:border-box}' +
        '.npw-gq-x{position:absolute;top:10px;right:12px;border:0;background:none;font-size:28px;line-height:1;cursor:pointer;color:#888}' +
        '.npw-gq-k{font-size:12px;letter-spacing:.25em;text-transform:uppercase;color:#9C8C5C;margin:0 0 6px}' +
        '.npw-gq h3{margin:0 0 4px;font-size:22px;color:#00050D}.npw-gq p.s{margin:0 0 16px;color:#777;font-size:14px}' +
        '.npw-gq-o{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}' +
        '.npw-gq-o button{padding:15px 10px;border:1px solid #e3dccd;border-radius:10px;background:#faf7f1;font:inherit;font-size:15px;cursor:pointer;color:#00050D}' +
        '.npw-gq-o button span{display:block;line-height:0;margin-bottom:8px}.npw-gq-o button small{display:block;color:#9C8C5C;font-size:12px;margin-top:3px}' +
        '.npw-gq-rush{background:#00050D;color:#E9EBE8;padding:12px 14px;margin:0 0 14px;font-size:14px}' +
        '.npw-gq-o button svg{width:34px!important;height:34px!important;display:inline-block}.npw-gq-b,.npw-gq-b *{border-radius:0!important}.npw-gq-o button{letter-spacing:.02em}' +
        '@media (hover:hover){.npw-gq-o button:hover{border-color:#C5B584;background:#f3ecdc}}' +
        '.npw-gq-g{display:grid!important;grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-rows:auto!important;height:auto!important;max-height:none!important;align-items:stretch;gap:10px}@media(max-width:560px){.npw-gq-g{grid-template-columns:repeat(2,minmax(0,1fr))!important}}' +
        '.npw-gq-g a{overflow-wrap:anywhere;display:flex!important;flex-direction:column;height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important;box-sizing:border-box;border:1px solid #eee;border-radius:0;padding:8px;color:#222;text-decoration:none;font-size:13px;line-height:1.3}' +
        '.npw-gq-g img{flex:none!important;width:100%!important;height:auto!important;max-height:none!important;aspect-ratio:1;object-fit:contain;background:#fff;margin-bottom:6px}.npw-gq-g a b{display:block;font-size:15px;margin-top:4px;color:#00050D}' +
        '.npw-gq-g small{display:block;color:#9C8C5C;margin-top:2px}.npw-gq-g a.npw-gq-cert{background:#00050D;color:#E9EBE8;display:flex;flex-direction:column;justify-content:center;text-align:center;padding:16px}' +
        '.npw-gq-g a.npw-gq-cert b{color:#C5B584;font-size:17px;overflow-wrap:normal;hyphens:auto}.npw-gq-g a.npw-gq-cert{overflow-wrap:normal}@media(max-width:560px){.npw-gq-g a.npw-gq-cert b{font-size:15px}}' +
        '.npw-gq-f{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}.npw-gq-f button{flex:1;min-width:160px;padding:12px;border:1px solid #00050D;border-radius:8px;background:#fff;font:inherit;cursor:pointer}' +
        '.npw-gq-f button.p{background:#00050D;color:#fff}.npw-gq-back{border:0;background:none;color:#777;font:inherit;cursor:pointer;padding:0;margin-top:12px;text-decoration:underline}';
      document.head.appendChild(st);
    }
    var I = function (k) { return NPW_ICO(k, 34); };
    var WHO = [[I('fem'), T('Мамі / жінці', 'Маме / женщине'), 'm'], [I('male'), T('Татові / чоловікові', 'Папе / мужчине'), 'd'], [I('love'), T('Коханій людині', 'Любимому человеку'), 'l'],
      [I('work'), T('Колезі / керівнику', 'Коллеге / руководителю'), 'c'], [I('home'), T('На новосілля', 'На новоселье'), 'h'], [I('self'), T('Собі', 'Себе'), 's']];
    var OCC = npwOccasion(ua);
    var WHY = [].concat(OCC ? [[I('tree'), T('До ', 'К ') + OCC.gen + '<small>' + (OCC.days ? T('через ', 'через ') + OCC.days + T(' дн.', ' дн.') : T('сьогодні', 'сегодня')) + '</small>', 'occ']] : [],
      [[I('cake'), T('День народження', 'День рождения'), 'bd'], [I('rings'), T('Річниця / весілля', 'Годовщина / свадьба'), 'ann'],
       [I('home'), T('Новосілля', 'Новоселье'), 'house'], [I('gift'), T('Просто так', 'Просто так'), 'none']]);
    var BUD = [[T('до 1 500 ₴', 'до 1 500 ₴'), 1500], [T('до 3 000 ₴', 'до 3 000 ₴'), 3000], [T('до 5 000 ₴', 'до 5 000 ₴'), 5000], [T('до 10 000 ₴', 'до 10 000 ₴'), 10000], [T('Без обмежень', 'Без ограничений'), 1e9]];
    var A = { who: null, b: 0, why: null }, data = null, shown = 0, list = [];
    var m = el('div', 'npw-gq');
    m.innerHTML = '<div class="npw-gq-b"><button type="button" class="npw-gq-x" aria-label="Закрити">×</button><div class="npw-gq-c"></div></div>';
    var C = m.querySelector('.npw-gq-c');
    function close() { m.remove(); if (location.hash === '#podarunok') history.replaceState(null, '', location.pathname + location.search); }
    m.addEventListener('click', function (e) { if (e.target === m || e.target.closest('.npw-gq-x')) close(); });
    document.body.appendChild(m);
    fetch(NPW_BASE + 'gifts.json?h=' + Math.floor(Date.now() / 3600000)).then(function (r) { return r.json(); })
      .then(function (j) { data = ((j && j.items) || []).filter(function (x) { return x[0] === site; }); if (A.b) result(); }).catch(function () { data = []; if (A.b) result(); });
    var fmt = function (n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); };
    function link(u) { try { var x = new URL(u); return L + x.pathname.replace(/^\/(uk|ru)(?=\/)/, ''); } catch (e) { return u; } }
    function opts(title, sub, items, cb) {
      C.innerHTML = '<p class="npw-gq-k">' + T('Підбір подарунка', 'Подбор подарка') + '</p><h3></h3><p class="s"></p><div class="npw-gq-o"></div>';
      C.querySelector('h3').textContent = title; C.querySelector('.s').textContent = sub;
      items.forEach(function (o) {
        var b = el('button'); b.type = 'button'; b.innerHTML = (o[0] ? '<span>' + o[0] + '</span>' : '') + o[1];
        b.onclick = function () { cb(o[2]); }; C.querySelector('.npw-gq-o').appendChild(b);
      });
    }
    function s0() { A.who = null; A.b = 0; A.why = null; opts(T('До якого свята подарунок?', 'К какому празднику подарок?'), T('Покажемо лише те, що є в наявності, і підкажемо, чи встигне доставка', 'Покажем только то, что есть в наличии, и подскажем, успеет ли доставка'), WHY, function (w) { A.why = w; if (w === 'house') { A.who = 'h'; s2(); } else s1(); }); }
    function s1() { opts(T('Кому шукаємо подарунок?', 'Кому ищем подарок?'), '', WHO, function (w) { A.who = w; s2(); }); }
    function s2() { opts(T('На яку суму?', 'На какую сумму?'), '', BUD.map(function (b) { return ['', b[0], b[1]]; }), function (b) { A.b = b; result(); }); }
    function pick() {
      var top = A.b, lo = top >= 1e9 ? 0 : top * 0.35;
      var c = data.filter(function (x) { return x[5].indexOf(A.who) >= 0 && x[2] <= top; });
      var good = c.filter(function (x) { return x[2] >= lo; }); if (good.length < 9) good = c;
      good.sort(function () { return Math.random() - 0.5; });
      var by = {}, order = [];   // по черзі з різних категорій — щоб не було 9 однакових ламп
      good.forEach(function (x) { if (!by[x[6]]) { by[x[6]] = []; order.push(x[6]); } by[x[6]].push(x); });
      var out = [];
      while (out.length < good.length) order.forEach(function (k) { var v = by[k].shift(); if (v) out.push(v); });
      return out;
    }
    function result() {
      if (!data) { C.innerHTML = '<p class="s">' + T('Підбираємо…', 'Подбираем…') + '</p>'; return; }
      list = pick(); shown = 0;
      var w = WHO.filter(function (x) { return x[2] === A.who; })[0], b = BUD.filter(function (x) { return x[1] === A.b; })[0];
      var rush = (A.why === 'occ' && OCC && OCC.days <= 3) ? '<p class="npw-gq-rush">' + T('До ', 'До ') + OCC.gen + ' ' + (OCC.days ? OCC.days + T(' дн.', ' дн.') : T('— сьогодні', '— сегодня')) +
        T(' — посилка може не встигнути. Подарунковий сертифікат приходить одразу після оплати, а отримувач обере сам.', ' — посылка может не успеть. Подарочный сертификат приходит сразу после оплаты, а получатель выберет сам.') + '</p>' : '';
      C.innerHTML = '<p class="npw-gq-k">' + T('Підбір подарунка', 'Подбор подарка') + '</p><h3>' + T('Ось що можна подарувати', 'Вот что можно подарить') + '</h3>' +
        '<p class="s">' + w[1] + ' · ' + b[0] + ' · ' + T('усе в наявності', 'всё в наличии') + '</p>' + rush + '<div class="npw-gq-g"></div>' +
        '<div class="npw-gq-f"><button type="button" class="m">' + T('Показати ще', 'Показать ещё') + '</button><button type="button" class="p">' + T('Допоможіть обрати', 'Помогите выбрать') + '</button></div>' +
        '<button type="button" class="npw-gq-back">' + T('← Змінити відповіді', '← Изменить ответы') + '</button>';
      var cert = NPW_CERT[site];
      if (cert) {
        var a = el('a', 'npw-gq-cert'); a.href = link(cert);
        a.innerHTML = '<span>' + T('Не впевнені?', 'Не уверены?') + '</span><b>' + T('Подарунковий сертифікат', 'Подарочный сертификат') + '</b><span>' + T('отримувач обере сам · приходить одразу', 'получатель выберет сам · приходит сразу') + '</span>';
        C.querySelector('.npw-gq-g').appendChild(a);
      }
      more();
      C.querySelector('.npw-gq-f .m').onclick = more;
      C.querySelector('.npw-gq-f .p').onclick = function () {
        close(); var q = T('Допоможіть підібрати подарунок: ', 'Помогите подобрать подарок: ') + w[1].toLowerCase() + ', ' + b[0];
        if (window.npwChatOpen) window.npwChatOpen(q);
      };
      C.querySelector('.npw-gq-back').onclick = s0;
      if (!list.length) C.querySelector('.npw-gq-g').insertAdjacentHTML('beforeend', '<p class="s" style="grid-column:1/-1">' + T('Під ці умови зараз нічого немає в наявності — спробуйте інший бюджет або напишіть нам, підберемо.', 'Под эти условия сейчас ничего нет в наличии — попробуйте другой бюджет или напишите нам, подберём.') + '</p>');
    }
    function more() {
      var g = C.querySelector('.npw-gq-g');
      list.slice(shown, shown + 9).forEach(function (x) {
        var a = el('a'); a.href = link(x[3]);
        var im = el('img'); im.loading = 'lazy'; im.alt = x[1]; im.src = x[4];
        a.appendChild(im); a.appendChild(document.createTextNode(x[1]));
        var bb = el('b'); bb.textContent = fmt(x[2]) + ' ₴'; a.appendChild(bb);
        var sm = el('small'); sm.textContent = x[6]; a.appendChild(sm);
        g.appendChild(a);
      });
      shown += 9;
      var mb = C.querySelector('.npw-gq-f .m'); if (mb) mb.style.display = shown >= list.length ? 'none' : '';
    }
    s0();
  }
  /* doctorson: слайд №2 головного слайдера — «Подарунок здорового сну» (відкриває підбір подарунка) */
  function initSonGiftSlide() {
    if (!/doctorson\.com\.ua$/.test(location.hostname)) return;
    var ua = !/^\/ru(\/|$)/.test(location.pathname), tries = 0;
    (function go() {
      var e = document.querySelector('.js_slider'), sw = e && e.swiper;
      if (!e) return;
      if (!sw || !sw.loopDestroy) { if (++tries < 40) setTimeout(go, 250); return; }
      var w = e.querySelector(':scope > .swiper-wrapper');
      if (!w || w.querySelector('[data-npw-gift]')) return;
      try { if (sw.params.loop) sw.loopDestroy(); } catch (x) {}
      var orig = [].slice.call(w.querySelectorAll(':scope > .swiper-slide:not(.swiper-slide-duplicate)'));
      if (!orig.length) return;
      var IMG = NPW_BASE + 'banners/podarunok-', lg = ua ? 'uk' : 'ru';
      var n = el('div', 'swiper-slide'); n.setAttribute('data-npw-gift', '');
      n.innerHTML = '<div class="slider__image"><picture><source media="(min-width: 576px)" srcset="' + IMG + 'd-' + lg + '.webp" type="image/webp">' +
        '<source media="(max-width: 575px)" srcset="' + IMG + 'm-' + lg + '.webp" type="image/webp">' +
        '<img class="img_resp" src="' + IMG + 'd-' + lg + '.webp" width="1920" height="810" loading="lazy" style="cursor:pointer" alt="' +
        (ua ? 'Підбір подарунка Doctor Son' : 'Подбор подарка Doctor Son') + '"></picture></div><div class="slider__text"></div>';
      var OC = npwOccasion(ua);
      if (OC) {
        var bd = el('div', 'npw-gs-badge');
        bd.textContent = (ua ? 'Подарунок до ' : 'Подарок к ') + OC.gen + ' · ' + (OC.days ? (ua ? 'через ' : 'через ') + OC.days + ' дн.' : (ua ? 'сьогодні' : 'сегодня'));
        n.querySelector('.slider__image').appendChild(bd);
        if (!document.getElementById('npw-gs-css')) { var cs = el('style'); cs.id = 'npw-gs-css';
          cs.textContent = '.slider__image{position:relative}.npw-gs-badge{position:absolute;left:7.8%;top:8%;background:#C5B584;color:#00050D;font:600 clamp(12px,1.2vw,20px)/1 Onest,Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;padding:.7em 1.1em;pointer-events:none}' +
            '@media(max-width:575px){.npw-gs-badge{left:0;right:0;top:0;text-align:center;font-size:10px;padding:.55em 1em}}'; document.head.appendChild(cs); }
      }
      w.insertBefore(n, orig[1] || null);
      try { if (sw.params.loop) sw.loopCreate(); sw.update(); if (sw.slideToLoop) sw.slideToLoop(sw.realIndex || 0, 0, false); } catch (x) {}
    })();
  }
  function initGiftQuiz() {
    if (window.__npwGq || !/doctor(deco|son)\.com\.ua$/.test(location.hostname)) return;
    window.__npwGq = true;
    window.npwGiftQuiz = npwGiftQuiz;
    document.addEventListener('click', function (e) {
      var t = e.target.closest && (e.target.closest('a[href*="#podarunok"], [data-npw-gq]') ||
        // doctorson: слайд, завантажений у «Слайдер» з файлом, у назві якого є «podarun»
        e.target.closest('.js_slider .swiper-slide'));
      if (!t) return;
      if (t.classList.contains('swiper-slide') && !/podarun/i.test((t.querySelector('img') || {}).src || '') &&
          !/podarun/i.test(((t.querySelector('source') || {}).srcset) || '')) return;
      e.preventDefault(); npwGiftQuiz();
    }, true);
    if (location.hash === '#podarunok') setTimeout(npwGiftQuiz, 600);
    window.addEventListener('hashchange', function () { if (location.hash === '#podarunok') npwGiftQuiz(); });
    if (/podarun/i.test(document.querySelector('.js_slider') ? document.querySelector('.js_slider').innerHTML : '')) {
      var css = el('style'); css.textContent = '.js_slider .swiper-slide img[src*="podarun"]{cursor:pointer}'; document.head.appendChild(css);
    }
  }
  function initDecoLightQuiz() {
    if (!/doctordeco/.test(location.hostname) || window.__npwLq) return;
    window.__npwLq = true;
    window.npwLightQuiz = npwLightQuiz;
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href$="#svitlo"], [data-npw-lq]');
      if (!a) return; e.preventDefault(); npwLightQuiz();
    }, true);
    if (location.hash === '#svitlo') setTimeout(npwLightQuiz, 600);
    // банер над списком товарів у розділах світла
    var crumbs = ((document.querySelector('.breadcrumbs, .breadcrumb, [class*="bread"]') || {}).textContent || '');
    var top = document.querySelector('.sorting-top-block');
    if (top && /Світло|Свет/.test(crumbs + ' ' + ((document.querySelector('h1') || {}).textContent || '')) && !document.querySelector('.npw-lq-ban')) {
      var bn = el('div', 'npw-lq-ban');
      bn.setAttribute('style', 'display:flex;align-items:center;gap:14px;margin:0 0 14px;padding:12px 16px;background:#f6f3ec;font-size:14px;line-height:1.4;cursor:pointer');
      bn.setAttribute('data-npw-lq', '');
      bn.innerHTML = '<span style="line-height:0">' + NPW_ICO('bulb', 30) + '</span><span style="flex:1;min-width:0"><span style="color:#1d1d1b">Не знаєте, що обрати?</span><br><span style="color:#777;font-size:13px">Підберемо світло для кімнати за 30 секунд</span></span>' +
        '<span style="font-size:12px;letter-spacing:.2em;text-transform:uppercase;color:#1d1d1b;border-bottom:1px solid #C5B584;padding-bottom:2px;white-space:nowrap">Підібрати →</span>';
      top.parentNode.insertBefore(bn, top);
    }
  }

  /* ---------- doctorson: квіз Smart Match v4 (живі ціни, заявка в Telegram) замість v3, якщо v4 уже завантажено ---------- */
  function initQuizV4() {
    if (!/doctorson\.com\.ua$/.test(location.hostname)) return;
    /* сайт при повторному завантаженні додає «-1», тому беремо найновішу доступну версію зі списку */
    var LIST = ['doctorsonsmartmatchv4-1.html', 'doctorsonsmartmatchv4.html'], best = null, RE = /doctorsonsmartmatchv(?:3|4(?:-\d+)?)\.html/;
    function fix(a) { if (best && a.href.indexOf(best) < 0) a.href = a.href.replace(RE, best); }
    (function next(i) {
      if (i >= LIST.length) return;
      fetch('/storage/files/' + LIST[i], { method: 'HEAD' }).then(function (r) {
        if (!r.ok) return next(i + 1);
        best = LIST[i];
        document.querySelectorAll('a[href*="doctorsonsmartmatchv"]').forEach(fix);
      }).catch(function () { next(i + 1); });
    })(0);
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href*="doctorsonsmartmatchv"]');
      if (a) fix(a);
    }, true);
  }


  /* ---------- doctorson: порівняння матраців (до 3) — картки каталогу, сторінка товару, квіз ----------
   * Дані: np/compare.json (make_quiz.py, що 3 год): модель -> характеристики + розміри з живою ціною й наявністю.
   * Список — localStorage npw_cmp; поділитися — ?npw_cmp=slug1,slug2&npw_sz=160×200; профіль з квізу — npw_profile. */
  var __npwCmpP = null;
  function npwCmpData() {
    if (!__npwCmpP) __npwCmpP = fetch(NPW_BASE + 'compare.json?h=' + Math.floor(Date.now() / 3600000))
      .then(function (r) { return r.json(); }).catch(function () { return { m: {} }; });
    return __npwCmpP;
  }
  function npwSlug(href) {
    try { var s = new URL(href, location.href).pathname.replace(/\/$/, '').split('/').pop(); } catch (e) { return ''; }
    return s.replace(/-\d{2,3}-(?:x|h|х)-\d{3}(?:-[a-z0-9]{2})?$/, '');
  }
  function npwCmpKey(d, k) {   /* slug картки/сторінки -> ключ моделі в compare.json */
    var u = d.u || {};
    if (d.m && d.m[k]) return k;
    if (u[k]) return u[k];
    for (var x in u) if (x.indexOf(k + '-') === 0) return u[x];   /* сторінка-батько моделі */
    return null;
  }
  function initCompare() {
    if (!/doctorson\.com\.ua$/.test(location.hostname) || window.__npwCmp) return;
    window.__npwCmp = true;
    var KEY = 'npw_cmp', MAX = 3;
    function list() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } }
    function save(a) { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) {} draw(); }
    function profile() { try { return JSON.parse(localStorage.getItem('npw_profile') || 'null') || {}; } catch (e) { return {}; } }
    var st = el('style');
    st.textContent =
      '.npw-cb{display:inline-flex;align-items:center;gap:6px;margin:6px 0 2px;padding:5px 10px;border:1px solid #C5B584;border-radius:20px;background:transparent;color:#C5B584;font:inherit;font-size:13px;line-height:1.2;cursor:pointer;align-self:flex-start}' +
      '.npw-cb.on{background:#C5B584;color:#111}' +
      /* картки в ряду однакової висоти: ціна й «Купити» на одній лінії, навіть якщо кнопки «Порівняти» немає */
      '.swiper-wrapper>.swiper-slide.good{height:auto;display:flex;flex-direction:column}' +
      '.swiper-slide.good>.good__info{flex:1 1 auto;display:flex;flex-direction:column}' +
      '.swiper-slide.good>.good__info>.good__desk{margin-top:0}.swiper-slide.good>.good__info>.npw-cb,.swiper-slide.good>.good__info>.good__price:not(.npw-cb+.good__price){margin-top:auto}' +
      '.npw-cbar{position:fixed;left:50%;transform:translateX(-50%);bottom:14px;z-index:2147482000;display:flex;align-items:center;gap:10px;padding:8px 8px 8px 16px;border-radius:30px;background:#111;border:1px solid #C5B584;color:#eee;font-size:14px;box-shadow:0 6px 24px rgba(0,0,0,.4);max-width:calc(100% - 24px);box-sizing:border-box}' +
      '.npw-cbar b{color:#C5B584}.npw-cbar button{border:0;border-radius:22px;padding:9px 16px;font:inherit;font-weight:700;cursor:pointer;background:#C5B584;color:#111;white-space:nowrap}' +
      '.npw-cbar .npw-cx{background:none;color:#999;padding:4px 8px;font-size:20px}' +
      '.npw-cm{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.6);overflow:auto;padding:12px;box-sizing:border-box}' +
      '.npw-cm-b{position:relative;max-width:1020px;margin:0 auto;background:#fff;color:#222;border-radius:14px;padding:20px 16px 24px;font-size:14px;line-height:1.4}' +
      '.npw-cm-b h3{margin:0 40px 4px 0;font-size:21px;color:#1d1d1b}.npw-cm-sub{color:#666;margin:0 0 12px}' +
      '.npw-cm-x{position:absolute;top:10px;right:14px;border:0;background:none;font-size:28px;line-height:1;cursor:pointer;color:#888}' +
      '.npw-cm-tools{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;margin:0 0 14px}' +
      '.npw-cm-sz{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.npw-cm-sz button{padding:5px 9px;border:1px solid #ccc;border-radius:16px;background:#fff;color:#333;font:inherit;font-size:13px;cursor:pointer}' +
      '.npw-cm-sz button.on{background:#1d1d1b;color:#fff;border-color:#1d1d1b}.npw-cm-dl{display:flex;align-items:center;gap:6px;cursor:pointer}.npw-cm-dl input{width:18px;height:18px;margin:0}' +
      '.npw-cm-grid{display:grid;gap:0 10px}' +
      '.npw-cm-h{text-align:center;padding-bottom:10px;position:relative}.npw-cm-h img{width:100% !important;max-width:150px;height:110px !important;object-fit:contain;display:block;margin:0 auto 6px}' +
      '.npw-cm-h a.n{color:#1d1d1b;font-weight:700;text-decoration:none;display:block;min-height:2.8em}.npw-cm-h .br{color:#8a7a4a;font-size:12px;text-transform:uppercase;letter-spacing:.04em}' +
      '.npw-cm-h .rm{position:absolute;top:0;right:0;border:0;background:#f1f1f1;border-radius:50%;width:26px;height:26px;cursor:pointer;color:#666}' +
      '.npw-cm-l{grid-column:1/-1;font-size:12px;color:#777;text-transform:uppercase;letter-spacing:.04em;padding:10px 0 3px;border-top:1px solid #eee}' +
      '.npw-cm-v{padding:2px 4px 8px;text-align:center;font-size:14px}.npw-cm-v.best{color:#1f7a3a;font-weight:700}.npw-cm-v.best:after{content:" ★";color:#C5B584}' +
      '.npw-cm-v.fit{color:#1f7a3a}.npw-cm-v.no{color:#b03a2e}.npw-cm-v .o{color:#999;text-decoration:line-through;font-size:12px;display:block}' +
      '.npw-cm-v .pr{font-size:18px;font-weight:800;color:#1d1d1b}.npw-cm-v .mo{display:block;font-size:12px;color:#666}' +
      '.npw-cm-buy{display:inline-block;margin-top:4px;padding:9px 12px;border-radius:8px;background:#1d1d1b;color:#fff !important;text-decoration:none;font-weight:700;font-size:13px}' +
      '.npw-cm-foot{margin-top:16px;padding:14px;border-radius:12px;background:#f7f5ee;display:flex;flex-wrap:wrap;gap:8px;align-items:center}' +
      '.npw-cm-foot input{flex:1 1 150px;min-width:0;padding:10px 12px;border:1px solid #ccc;border-radius:8px;font:inherit;font-size:16px;background:#fff;color:#222}' +
      '.npw-cm-foot button{padding:11px 14px;border:0;border-radius:8px;font:inherit;font-weight:700;cursor:pointer;background:#C5B584;color:#111}' +
      '.npw-cm-foot .sh{background:#fff;border:1px solid #C5B584}.npw-cm-msg{flex:1 1 100%;font-size:13px;color:#555}' +
      '.npw-cm-diff .same{display:none}';
    document.head.appendChild(st);

    var bar = el('div', 'npw-cbar'); bar.style.display = 'none';
    document.body.appendChild(bar);
    function draw() {
      var a = list();
      document.querySelectorAll('.npw-cb').forEach(function (b) {
        var on = a.indexOf(b.getAttribute('data-s')) >= 0, t = on ? '✓ У порівнянні' : '⇄ Порівняти';
        if (b.classList.contains('on') !== on) b.classList.toggle('on', on);
        if (b.textContent !== t) b.textContent = t;   /* без зайвих змін DOM — інакше інші спостерігачі зациклюються */
      });
      if (!a.length) { bar.style.display = 'none'; bar.removeAttribute('data-n'); return; }
      bar.style.display = 'flex';
      if (bar.getAttribute('data-n') === String(a.length)) return;
      bar.setAttribute('data-n', String(a.length));
      bar.innerHTML = '<span>Порівняння: <b>' + a.length + '</b> з ' + MAX + '</span>' +
        '<button type="button" class="go">' + (a.length > 1 ? 'Порівняти' : 'Додайте ще модель') + '</button><button type="button" class="npw-cx" aria-label="Очистити">×</button>';
      bar.querySelector('.go').onclick = function () { if (list().length > 1) open(); };
      bar.querySelector('.npw-cx').onclick = function () { save([]); };
    }
    function toggle(s) {
      var a = list(), i = a.indexOf(s);
      if (i >= 0) a.splice(i, 1); else { a.push(s); if (a.length > MAX) a.shift(); }
      save(a);
    }
    function isMattress(t) { return /матрац/i.test(t) && !/наматрац|підматрац|топер|чохол/i.test(t); }
    function addBtn(where, slug, before) {
      if (!slug || where.querySelector('.npw-cb')) return;
      var b = el('button', 'npw-cb'); b.type = 'button'; b.setAttribute('data-s', slug);
      b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); toggle(slug); });
      if (before) where.insertBefore(b, before); else where.appendChild(b);
      npwCmpData().then(function (d) { if (d.m && !npwCmpKey(d, slug)) b.remove(); });   /* немає даних — кнопку не показуємо */
    }
    function scan(root) {
      var added = false;
      (root.querySelectorAll ? root : document).querySelectorAll('.good .good__info').forEach(function (inf) {
        var a = inf.querySelector('a.good__title'); if (!a || !isMattress(a.textContent)) return;
        if (!inf.querySelector('.npw-cb')) { addBtn(inf, npwSlug(a.href), inf.querySelector('.good__price')); added = true; }
      });
      if (added) draw();
    }
    var h1 = document.querySelector('.good-page__title'), btns = document.querySelector('.good-page__buttons');
    if (h1 && btns && isMattress(h1.textContent)) {
      var w = el('div'); btns.after(w); addBtn(w, npwSlug(location.href));
    }
    scan(document);
    new MutationObserver(function (m) { m.forEach(function (r) { r.addedNodes.forEach(function (n) { if (n.nodeType === 1 && !n.closest('.npw-cm,.npw-cbar')) scan(n); }); }); })
      .observe(document.body, { childList: true, subtree: true });

    var FIRM = { soft: "м'яка", medium: 'середня', firm: 'жорстка' };
    var FT = { removable: 'знімний чохол', two_sided: 'двосторонній', zones: 'зони підтримки', ventilation: 'вентиляція', memory: 'memory foam', latex: 'латекс', horsehair: 'кінський волос', coconut: 'кокос', wool: 'вовна' };
    function open(sz0) {
      npwCmpData().then(function (d) {
        var u = d.u || {}, keys = [];
        list().forEach(function (k) { var r = npwCmpKey(d, k); if (r && keys.indexOf(r) < 0) keys.push(r); });
        if (keys.length < 1) { alert('Немає даних для порівняння цих моделей. Зверніться до консультанта.'); return; }
        var ms = keys.map(function (k) { return d.m[k]; });
        var sizes = {}; ms.forEach(function (m) { Object.keys(m.s).forEach(function (z) { sizes[z] = (sizes[z] || 0) + 1; }); });
        var zs = Object.keys(sizes).sort(function (a, b) { var x = a.split('×').map(Number), y = b.split('×').map(Number); return x[0] - y[0] || x[1] - y[1]; });
        var pr = profile();
        var sz = sz0 && sizes[sz0] ? sz0 : (pr.size && sizes[pr.size] ? pr.size : (zs.filter(function (z) { return sizes[z] === ms.length; }).indexOf('160×200') >= 0 ? '160×200' :
          zs.slice().sort(function (a, b) { return sizes[b] - sizes[a]; })[0]));
        var m = document.querySelector('.npw-cm') || el('div', 'npw-cm');
        var n = ms.length, cols = 'repeat(' + n + ',minmax(0,1fr))';
        function cell(cls, html) { return '<div class="npw-cm-v ' + (cls || '') + '">' + html + '</div>'; }
        var rows = [];
        function row(label, vals, bestIdx, extraCls) {
          var same = vals.every(function (v) { return String(v.replace ? v.replace(/<[^>]+>/g, '') : v) === String(vals[0].replace ? vals[0].replace(/<[^>]+>/g, '') : vals[0]); });
          rows.push('<div class="npw-cm-l' + (same && n > 1 ? ' same' : '') + '">' + label + '</div>' + vals.map(function (v, i) {
            return cell((same && n > 1 ? 'same ' : '') + (bestIdx && bestIdx.indexOf(i) >= 0 && !same ? 'best ' : '') + ((extraCls && extraCls[i]) || ''), v || '—');
          }).join(''));
        }
        function bestOf(nums, max) {
          var ok = nums.filter(function (x) { return x != null; }); if (ok.length < 2) return [];
          var b = max ? Math.max.apply(null, ok) : Math.min.apply(null, ok);
          return nums.map(function (x, i) { return x === b ? i : -1; }).filter(function (i) { return i >= 0; });
        }
        var S = ms.map(function (x) { return x.s[sz]; });
        var head = ms.map(function (x, i) {
          var s = S[i], url = s ? s[5] : (x.s[Object.keys(x.s)[0]] || [])[5];
          return '<div class="npw-cm-h"><button type="button" class="rm" data-k="' + keys[i] + '" aria-label="Прибрати">×</button>' +
            (x.img ? '<img loading="lazy" src="' + x.img + '" alt="">' : '') + '<div class="br">' + (x.b || '') + '</div>' +
            '<a class="n" href="' + (url || '#') + '">' + x.n.replace(/</g, '&lt;') + '</a></div>';
        }).join('');
        var prices = S.map(function (s) { return s ? s[1] : null; });
        row('Ціна, ' + sz + ' см', S.map(function (s) {
          return s ? (s[2] && s[2] > s[1] ? '<span class="o">' + fmtUAH(s[2]) + ' ₴</span>' : '') + '<span class="pr">' + fmtUAH(s[1]) + ' ₴</span>' +
            (s[1] >= 3000 ? '<span class="mo">або від ' + fmtUAH(s[1] / 6) + ' ₴/міс</span>' : '') : 'немає цього розміру';
        }), bestOf(prices, false));
        row('Доставка', S.map(function (s) { return s ? (s[3] ? '✓ В наявності — отримаєте ' + npwDeliveryDate(ms[S.indexOf(s)].b) + (s[4] && s[4] <= 3 ? '<br><small>залишилось ' + s[4] + ' шт.</small>' : '') : 'Під замовлення, до 1 місяця') : '—'; }),
          S.map(function (s, i) { return s && s[3] ? i : -1; }).filter(function (i) { return i >= 0 && S.some(function (x) { return x && !x[3]; }); }));
        row('Конструкція', ms.map(function (x) { return x.t === 'spring' ? 'Пружинний' : 'Безпружинний'; }));
        var wantF = pr.firmness && pr.firmness !== 'any' ? pr.firmness : null;
        row('Жорсткість' + (wantF ? ' (ви обрали: ' + FIRM[wantF] + ')' : ''), ms.map(function (x) { return x.f.map(function (f) { return FIRM[f]; }).join(' / '); }),
          null, ms.map(function (x) { return wantF ? (x.f.indexOf(wantF) >= 0 ? 'fit' : '') : ''; }));
        row('Висота', ms.map(function (x) { return x.h ? x.h + ' см' : ''; }));
        var wt = Number(pr.weight) || 0;
        row('Навантаження на місце' + (wt ? ' (ваша вага ' + wt + ' кг)' : ''), ms.map(function (x) { return x.l ? (x.l >= 999 ? 'без обмежень' : 'до ' + x.l + ' кг') + (wt ? (x.l >= wt ? ' ✓' : ' ✕') : '') : 'уточнить консультант'; }),
          bestOf(ms.map(function (x) { return x.l || null; }), true), ms.map(function (x) { return wt && x.l ? (x.l >= wt ? 'fit' : 'no') : ''; }));
        row('Пружинний блок', ms.map(function (x) { return x.t === 'spring' ? (x.pk ? x.pk : x.ft.indexOf('independent') >= 0 ? 'незалежний (Pocket)' : x.ft.indexOf('bonnell') >= 0 ? 'залежний (Bonnell)' : (x.pk || '')) : 'без пружин'; }));
        row('Матеріали', ms.map(function (x) { if (x.mt && x.mt.length) return x.mt.join(', '); return ['memory', 'latex', 'horsehair', 'coconut', 'wool'].filter(function (k) { return x.ft.indexOf(k) >= 0; }).map(function (k) { return FT[k]; }).join(', ') || x.mat; }));
        row('Особливості', ms.map(function (x) { return ['zones', 'removable', 'two_sided', 'ventilation'].filter(function (k) { return x.ft.indexOf(k) >= 0; }).map(function (k) { return FT[k]; }).join(', '); }));
        row('Гарантія', ms.map(function (x) { return x.w ? (x.w >= 12 ? x.w / 12 + (x.w / 12 === 1 ? ' рік' : x.w / 12 < 5 ? ' роки' : ' років') : x.w + ' міс.') : ''; }),
          bestOf(ms.map(function (x) { return x.w || null; }), true));
        row('Країна', ms.map(function (x) { return x.c || ''; }));
        row('', S.map(function (s, i) { return s ? '<a class="npw-cm-buy" href="' + s[5] + '">Купити ' + sz + '</a>' : '<a class="npw-cm-buy" href="' + (ms[i].s[Object.keys(ms[i].s)[0]] || [])[5] + '">Інші розміри</a>'; }));
        var diffOn = m.classList.contains('npw-cm-diff');
        m.innerHTML = '<div class="npw-cm-b"><button type="button" class="npw-cm-x" aria-label="Закрити">×</button><h3>Порівняння матраців</h3>' +
          '<p class="npw-cm-sub">Ціни й наявність оновлено ' + (d.date || '') + '. ★ — найкраще значення в рядку' + (wt ? ', ✓ — підходить під вашу вагу з квізу' : '') + '.</p>' +
          '<div class="npw-cm-tools"><span class="npw-cm-sz">Розмір: ' + zs.map(function (z) { return '<button type="button" data-z="' + z + '"' + (z === sz ? ' class="on"' : '') + '>' + z + '</button>'; }).join('') + '</span>' +
          '<label class="npw-cm-dl"><input type="checkbox" class="df"' + (diffOn ? ' checked' : '') + '> Тільки відмінності</label></div>' +
          '<div class="npw-cm-grid" style="grid-template-columns:' + cols + '">' + head + '</div><div class="npw-cm-grid" style="grid-template-columns:' + cols + '">' + rows.join('') + '</div>' +
          '<div class="npw-cm-foot"><div class="npw-cm-msg">Не можете обрати? Менеджер безкоштовно допоможе — надішліть порівняння, і вам передзвонять.</div>' +
          '<input name="n" placeholder="Ім\'я" autocomplete="name"><input name="p" type="tel" placeholder="Телефон *" autocomplete="tel">' +
          '<button type="button" class="snd">Надіслати менеджеру</button><button type="button" class="sh">Поділитися порівнянням</button></div></div>';
        if (!m.parentNode) document.body.appendChild(m);
        document.documentElement.style.overflow = 'hidden';
        function close() { m.remove(); document.documentElement.style.overflow = ''; }
        m.onclick = function (e) {
          if (e.target === m || e.target.closest('.npw-cm-x')) return close();
          var rm = e.target.closest('.rm');
          if (rm) { var a = list(); a.splice(a.indexOf(rm.getAttribute('data-k')), 1); save(a); if (a.length) open(sz); else close(); }
        };
        m.querySelectorAll('.npw-cm-sz button').forEach(function (b) { b.onclick = function () { open(b.getAttribute('data-z')); }; });
        m.querySelectorAll('.npw-cm-h img').forEach(function (i) { i.onerror = function () { i.style.visibility = 'hidden'; }; });
        m.querySelector('.df').onchange = function () { m.classList.toggle('npw-cm-diff', this.checked); };
        var msg = m.querySelector('.npw-cm-msg');
        var link = location.origin + '/uk?npw_cmp=' + keys.join(',') + '&npw_sz=' + encodeURIComponent(sz);
        m.querySelector('.sh').onclick = function () {
          if (navigator.share) { navigator.share({ title: 'Порівняння матраців Doctor Son', url: link }).catch(function () {}); return; }
          try { navigator.clipboard.writeText(link); msg.textContent = 'Посилання скопійовано — надішліть його в месенджер.'; } catch (e) { msg.textContent = link; }
        };
        m.querySelector('.snd').onclick = function () {
          var ph = m.querySelector('[name=p]').value.trim();
          if (ph.replace(/\D/g, '').length < 10) { msg.textContent = 'Вкажіть, будь ласка, номер телефону.'; msg.style.color = '#b03a2e'; return; }
          var det = ['Порівнює (' + sz + '):'].concat(ms.map(function (x, i) { return '• ' + x.n + (S[i] ? ' — ' + fmtUAH(S[i][1]) + ' ₴' + (S[i][3] ? ', в наявності' : ', під замовлення') : ' — немає розміру'); }));
          if (wt) det.push('Вага з квізу: ' + wt + ' кг');
          det.push('Посилання: ' + link);
          if (MONO_API) fetch(MONO_API + '/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
            body: JSON.stringify({ site: 'son', lead: 'порівняння матраців', name: m.querySelector('[name=n]').value.trim(), phone: ph, details: det.join('\n'), items: [] }) }).catch(function () {});
          msg.style.color = '#1f7a3a'; msg.textContent = 'Дякуємо! Менеджер зв\'яжеться з вами найближчим часом.';
          this.disabled = true; this.textContent = 'Надіслано ✓';
        };
      });
    }
    var q = new URLSearchParams(location.search);
    if (q.get('npw_cmp')) { save(q.get('npw_cmp').split(',').slice(0, MAX)); open(q.get('npw_sz')); }
    draw();
  }

  /* Сторінки категорій DoctorDeco: за замовчуванням «Спочатку новинки» (якщо покупець не обрав сортування сам) */
  function initDecoNewFirst() {
    if (!/doctordeco\.com\.ua$/.test(location.hostname) || /[?&]sorting=/.test(location.search)) return;
    var sel = document.querySelector('select.sorting_select');
    if (!sel || !window.jQuery || sel.value !== 'default' || !sel.querySelector('option[value="new_desc"]')) return;
    var $s = window.jQuery(sel);
    $s.val('new_desc').trigger('change');
    if ($s.niceSelect) try { $s.niceSelect('update'); } catch (e) {}
    if ($s.selectric) try { $s.selectric('refresh'); } catch (e) {}
  }


  /* ---------- обидва сайти: перемикач Doctor Son ↔ DoctorDeco (варіант B) + блок у картці (варіант C), затвердив Ігор 31.12.2026 ---------- */
  function initCrossSites() {
    var son = /doctorson\.com\.ua$/.test(location.hostname), deco = /doctordeco\.com\.ua$/.test(location.hostname);
    if ((!son && !deco) || document.querySelector('.npw-xsite:not([data-edge])') || document.querySelector('.npw-xcard') || /\/(cart|order|checkout|success-purchase|order_confirmed)/.test(location.pathname)) return;
    var ru = /^\/ru(\/|$)/.test(location.pathname);
    function u(base, place) { return base + (base.indexOf('?') < 0 ? '?' : '&') + 'utm_source=' + (son ? 'doctorson' : 'doctordeco') + '&utm_medium=crosslink&utm_campaign=' + place; }
    function track(a, place) { a.addEventListener('click', function () { if (typeof gtag === 'function') try { gtag('event', 'npw_crosslink', { place: place, to: son ? 'deco' : 'son' }); } catch (e) {} }); }
    var st = el('style');
    st.textContent = '.npw-xsite{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:4px 10px;padding:7px 12px;font:13px/1.35 Arial,sans-serif;text-align:center;text-decoration:none;position:relative;z-index:5}' +
      '.npw-xsite.s{background:#14213d;color:#fff}.npw-xsite.d{background:#f3f1ec;color:#222}.npw-xsite b{font-weight:700}' +
      '.npw-xsite i{font-style:normal;border-radius:12px;padding:3px 11px;font-weight:600;white-space:nowrap}.npw-xsite.s i{background:#c8b583;color:#000}.npw-xsite.d i{background:#111;color:#c8b583}' +
      '.npw-xcard{margin:16px 0;padding:16px;border-radius:12px;background:#f7f4ec;border:1px solid #c8b583;color:#222;font-family:Arial,sans-serif}' +
      '.npw-xcard h4{font:600 16px Arial,sans-serif;margin:0 0 10px;color:#111}.npw-xcard .c{display:flex;gap:8px;flex-wrap:wrap}' +
      '.npw-xcard .c a{border:1px solid #c8b583;border-radius:20px;padding:8px 12px;font-size:14px;color:#222;background:#fff;text-decoration:none}' +
      '.npw-xcard p{margin:10px 0 0;font-size:13px;color:#555}.npw-xcard p b{color:#111}';
    document.head.appendChild(st);

    /* B: смужка зверху */
    var bar = el('a', 'npw-xsite ' + (son ? 's' : 'd'));
    if (son) { bar.href = u('https://doctordeco.com.ua/' + (ru ? 'ru' : 'uk'), 'top'); bar.innerHTML = ru ? '<span>Ещё у нас: <b>DoctorDeco</b> — свет, мебель и декор для спальни</span><i>Перейти →</i>' : '<span>Ще в нас: <b>DoctorDeco</b> — світло, меблі й декор для спальні</span><i>Перейти →</i>'; }
    else { bar.href = u('https://doctorson.com.ua/' + (ru ? 'ru' : 'uk'), 'top'); bar.innerHTML = ru ? '<span>Ещё у нас: <b>Doctor Son</b> — итальянские матрасы и подушки</span><i>Перейти →</i>' : '<span>Ще в нас: <b>Doctor Son</b> — італійські матраци й подушки</span><i>Перейти →</i>'; }
    var preBar = document.querySelector('.npw-xsite[data-edge]');   // DoctorDeco: смужка вже в HTML (site-edge)
    if (preBar) track(preBar, 'top');
    else track(bar, 'top');
    if (preBar) {}
    else if (deco) {
      var hd = document.querySelector('header.header'), mw = document.querySelector('.main-wrap');
      /* як у initDecoTopBar: на телефоні іконки шапки рахуються від її верху, тому — під шапкою */
      if (hd && innerWidth > 767) hd.insertBefore(bar, hd.firstChild);
      else if (mw) mw.insertBefore(bar, mw.firstChild);
      else document.body.insertBefore(bar, document.body.firstChild);
    } else document.body.insertBefore(bar, document.body.firstChild);

    /* C: блок у картці */
    var box = el('div', 'npw-xcard'), L = 'https://doctordeco.com.ua/' + (ru ? 'ru' : 'uk') + '/';
    if (son) {
      var chars = document.querySelector('.good-page__chars');
      if (!chars || !document.querySelector('.good-page__price')) return;
      var links = ru ? [['🛏 Кровати', 'krovaty'], ['🗄 Тумбочки', 'tumbochka'], ['💡 Настольные лампы', 'nastolynye-lampy'], ['🕯 Бра', 'bra'], ['🪞 Зеркала', 'zerkala']]
                     : [['🛏 Ліжка', 'krovaty'], ['🗄 Тумби', 'tumbochka'], ['💡 Настільні лампи', 'nastolynye-lampy'], ['🕯 Бра', 'bra'], ['🪞 Дзеркала', 'zerkala']];
      box.innerHTML = '<h4>' + (ru ? 'Для спальни с этим матрасом' : 'До спальні з цим матрацом') + '</h4><div class="c">' +
        links.map(function (x) { return '<a href="' + u(L + x[1], 'card') + '">' + x[0] + '</a>'; }).join('') + '</div><p>' +
        (ru ? 'Свет и мебель в нашем магазине <b>DoctorDeco</b>' : 'Світло й меблі в нашому магазині <b>DoctorDeco</b>') + '</p>';
      chars.parentNode.insertBefore(box, chars.nextSibling);
    } else {
      var h1 = document.querySelector('h1.good-page-title'), info = document.querySelector('.good-page-info');
      var bc = (document.querySelector('.breadcrumbs') || {}).textContent || '';
      if (!h1 || !info || !/ліжк|кроват|\bbed\b/i.test(bc + ' ' + h1.textContent + ' ' + location.pathname.replace(/-/g, ' '))) return;
      var S = 'https://doctorson.com.ua/' + (ru ? 'ru' : 'uk');
      box.innerHTML = '<h4>' + (ru ? 'Матрас под эту кровать' : 'Матрац під це ліжко') + '</h4><div class="c">' +
        '<a href="' + u(S, 'card') + '">' + (ru ? '🧠 Подобрать матрас за 30 секунд' : '🧠 Підібрати матрац за 30 секунд') + '</a></div><p>' +
        (ru ? 'Итальянские матрасы в нашем магазине <b>Doctor Son</b>' : 'Італійські матраци в нашому магазині <b>Doctor Son</b>') + '</p>';
      info.appendChild(box);
    }
    [].forEach.call(box.querySelectorAll('a'), function (a) { track(a, 'card'); });
  }

  function init() {
    if (/order_confirmed|success-purchase/.test(location.pathname)) { try { sessionStorage.removeItem('npw_son_form'); } catch (e) {} }
    initDeco(); initSon(); initSonProduct(); initDecoMono(); initPriceBadges(); initSonCards(); initSonSchema(); initDecoSchema(); initTextFixes(); initDescHeadings(); initTgCompact(); initSonPolish(); initSonShare(); initDecoTryon(); initDecoXsell(); initLazyTawk(); initStockLeft(); initSonRecs(); initSonGift(); initSonCartBundle(); initSonNoDupSlider(); initSonPopular(); initSonHome(); initSonSizeLabels(); initRecent(); initSonWhy(); initSonStickyBuy(); initOrderNotify(); initCare(); initReferral(); initSonMonthly(); initQuizV4(); initCompare(); initLeads(); initFooterLegal(); initSonFaq(); initSonEmptyPages(); initDecoWhy(); initDecoAbout(); initDecoClocks(); initDecoSlider(); initDecoType(); initDecoBulbs(); initDecoTileStock(); initDecoLightQuiz(); initGiftQuiz(); initSonGiftSlide(); initDecoAccLast(); initDecoRooms(); initDecoCartTrust(); initDecoCheckout(); initDecoTopBar(); initBlackout(); initValues(); initDecoOnline(); initPolicyPages(); setTimeout(initAdvisor, 400); setTimeout(initDecoFit, 1500); initDecoFilter(); initDecoStyle(); initDecoMenu(); initDecoAdsConv(); initBiz(); initCrossSites(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
