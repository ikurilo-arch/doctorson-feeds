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

  function css() {
    if (document.getElementById('npw-style')) return;
    var st = el('style');
    st.id = 'npw-style';
    st.textContent =
      '.npw{position:relative;width:100%;margin-bottom:12px}#delivery_2 .npw.cart-input-wrap{margin-bottom:18px}' +
      '.npw label{display:block;font-size:14px;margin-bottom:6px}' +
      '.npw input{width:100%;box-sizing:border-box}' +
      '.npw-list{position:absolute;left:0;right:0;top:100%;z-index:50;background:#fff;border:1px solid #C5B584;' +
      'max-height:280px;overflow-y:auto;display:none;box-shadow:0 6px 18px rgba(0,0,0,.12)}' +
      '.npw-list div{padding:9px 12px;cursor:pointer;font-size:14px;line-height:1.35;border-bottom:1px solid #f1ede2}' +
      '.npw-list div:hover,.npw-list div.act{background:#f6f2e6}' +
      '.npw-list .npw-empty{cursor:default;color:#888}' +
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
      '.npw-son .npw-err{font-size:14px}';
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

    var reqId = 0;
    city.input.addEventListener('input', debounce(function () {
      state.city = null; state.wh = null;
      if (wh) { wh.input.value = ''; wh.input.disabled = true; wh.input.placeholder = 'Спочатку оберіть місто'; }
      changed();
      var q = city.input.value.trim();
      if (q.length < 2) { city.hide(); return; }
      var my = ++reqId;
      np('searchSettlements', { CityName: q, Limit: '20', Page: '1' }).then(function (r) {
        if (my !== reqId) return;
        var a = (r && r.data && r.data[0] && r.data[0].Addresses) || [];
        city.render(a.filter(function (x) { return !withWh || (x.Warehouses > 0 && x.DeliveryCity); })
          .map(function (x) { return { label: x.Present, ref: x.DeliveryCity }; }));
      }).catch(function () { city.render([], 'Не вдалося завантажити, спробуйте ще раз'); });
    }, 250));

    city.onPick(function (it) {
      state.city = it; state.wh = null;
      if (wh) {
        wh.input.disabled = false; wh.input.value = '';
        wh.input.placeholder = 'Номер відділення або вулиця';
        loadWh(''); wh.input.focus();
      }
      changed();
    });

    var whReq = 0;
    function loadWh(q) {
      if (!state.city || !wh) return;
      var my = ++whReq;
      np('getWarehouses', { CityRef: state.city.ref, FindByString: q, Limit: '50', Page: '1' }).then(function (r) {
        if (my !== whReq) return;
        var a = (r && r.data) || [];
        a.sort(function (x, y) { return (+x.Number || 0) - (+y.Number || 0); });
        wh.render(a.map(function (x) { return { label: x.Description, ref: x.Ref }; }));
      }).catch(function () { wh.render([], 'Не вдалося завантажити, спробуйте ще раз'); });
    }
    if (wh) {
      wh.input.addEventListener('input', debounce(function () { state.wh = null; changed(); loadWh(wh.input.value.trim()); }, 250));
      wh.input.addEventListener('focus', function () { if (state.city && !state.wh) loadWh(wh.input.value.trim()); });
      wh.onPick(function (it) { state.wh = it; changed(); });
    }

    return {
      city: city, wh: wh, state: state,
      text: function () {
        var v = state.city ? state.city.label : city.input.value.trim();
        if (state.wh) v += '; Нова пошта: ' + state.wh.label;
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

    /* Не даємо оформити замовлення з доставкою НП без вибраного відділення */
    function guard(ev) {
      var t = ev.target;
      if (ev.type === 'click' && !(t && t.closest && t.closest('#do_order_btn'))) return;
      if (ev.type === 'submit' && t !== form) return;
      var npRadio = document.getElementById('new_post');
      if (!npRadio || !npRadio.checked || p.state.wh) return;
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
    sec.appendChild(radioGroup('payment', SON_PAYMENT, 'cod'));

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
      var lines = ['Доставка: ' + d.label + (where ? ' — ' + where : ''), 'Оплата: ' + pay.label];
      if (comment.value.trim()) lines.push('Коментар: ' + comment.value.trim());
      hContent.value = lines.join('\n');
      npP.showDone(d.id === 'np' && npP.state.wh ? '✓ ' + where : '');
      if (addr.value.trim()) addrErr.style.display = 'none';
    }
    sec.addEventListener('change', function (ev) { if (ev.target.getAttribute('data-npw')) sync(); });
    sync();

    /* Перевірка перед відправкою */
    form.addEventListener('click', function (ev) {
      if (!(ev.target.closest && ev.target.closest('.js_form__submit'))) return;
      sync();
      var d = chosen(SON_DELIVERY), bad = false;
      if (d.id === 'np' && !npP.state.wh) {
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
    var first = document.querySelector('input[name="good_id"]');
    if (!first) return;
    var currentId = first.value;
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
          document.querySelectorAll('input[name="good_id"]').forEach(function (i) { if (i.value === currentId) i.value = id; });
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

  function init() { initDeco(); initSon(); initSonProduct(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
