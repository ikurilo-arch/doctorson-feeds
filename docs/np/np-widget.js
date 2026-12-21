/* Вибір міста та відділення Нової пошти в кошику.
 * Підключення: <script src="https://ikurilo-arch.github.io/doctorson-feeds/np/np-widget.js" defer></script>
 * Дані беруться напряму з відкритого API Нової пошти (ключ не потрібен).
 * Вибране місто та відділення записуються в поле "city" форми замовлення,
 * тому потрапляють у замовлення в адмінці без змін на сервері сайту.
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

  function css() {
    if (document.getElementById('npw-style')) return;
    var st = document.createElement('style');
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
      '.npw-done{font-size:13px;color:#4a7d3a;margin-top:6px;display:none}';
    document.head.appendChild(st);
  }

  /* Поле з випадаючим списком підказок */
  function makeField(labelText, placeholder) {
    var box = document.createElement('div');
    box.className = 'npw cart-input-wrap';
    box.innerHTML = '<label class="cart-input-name"></label><input type="text" autocomplete="off" class="npw-input cart-input">' +
      '<div class="npw-list"></div>';
    box.querySelector('label').textContent = labelText;
    var input = box.querySelector('input');
    input.placeholder = placeholder;
    var list = box.querySelector('.npw-list');
    var items = [], onPick = null, active = -1;

    function render(arr, emptyText) {
      items = arr; active = -1;
      list.innerHTML = '';
      if (!arr.length) {
        var e = document.createElement('div'); e.className = 'npw-empty'; e.textContent = emptyText || 'Нічого не знайдено';
        list.appendChild(e);
      }
      arr.forEach(function (it, i) {
        var d = document.createElement('div'); d.textContent = it.label;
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

  function init() {
    var block = document.getElementById('delivery_2');
    var form = document.getElementById('order_form');
    if (!block || !form) return;
    var target = block.querySelector('input[name="city"]');
    if (!target || block.querySelector('.npw')) return;
    css();

    var wrap = target.closest('.cart-input-wrap') || target.parentNode;
    wrap.style.display = 'none';

    var city = makeField('Місто *', 'Почніть вводити назву міста');
    var wh = makeField('Відділення або поштомат *', 'Спочатку оберіть місто');
    wh.input.disabled = true;
    var err = document.createElement('div'); err.className = 'npw-err';
    var done = document.createElement('div'); done.className = 'npw-done';
    wh.box.appendChild(err); wh.box.appendChild(done);
    wrap.parentNode.insertBefore(city.box, wrap);
    wrap.parentNode.insertBefore(wh.box, wrap);

    var state = { city: null, wh: null };
    function sync() {
      var v = '';
      if (state.city) v = state.city.label;
      if (state.wh) v += '; Нова пошта: ' + state.wh.label;
      target.value = v;
      done.style.display = state.wh ? 'block' : 'none';
      done.textContent = state.wh ? '✓ Доставка: ' + v : '';
      if (state.wh) err.style.display = 'none';
    }

    var reqId = 0;
    city.input.addEventListener('input', debounce(function () {
      state.city = null; state.wh = null; wh.input.value = ''; wh.input.disabled = true;
      wh.input.placeholder = 'Спочатку оберіть місто'; sync();
      var q = city.input.value.trim();
      if (q.length < 2) { city.hide(); return; }
      var my = ++reqId;
      np('searchSettlements', { CityName: q, Limit: '20', Page: '1' }).then(function (r) {
        if (my !== reqId) return;
        var a = (r && r.data && r.data[0] && r.data[0].Addresses) || [];
        city.render(a.filter(function (x) { return x.Warehouses > 0 && x.DeliveryCity; })
          .map(function (x) { return { label: x.Present, ref: x.DeliveryCity }; }));
      }).catch(function () { city.render([], 'Не вдалося завантажити, спробуйте ще раз'); });
    }, 250));

    city.onPick(function (it) {
      state.city = it; state.wh = null; wh.input.disabled = false; wh.input.value = '';
      wh.input.placeholder = 'Номер відділення або вулиця'; sync();
      loadWh(''); wh.input.focus();
    });

    var whReq = 0;
    function loadWh(q) {
      if (!state.city) return;
      var my = ++whReq;
      np('getWarehouses', { CityRef: state.city.ref, FindByString: q, Limit: '50', Page: '1' }).then(function (r) {
        if (my !== whReq) return;
        var a = (r && r.data) || [];
        a.sort(function (x, y) { return (+x.Number || 0) - (+y.Number || 0); });
        wh.render(a.map(function (x) { return { label: x.Description, ref: x.Ref }; }));
      }).catch(function () { wh.render([], 'Не вдалося завантажити, спробуйте ще раз'); });
    }
    wh.input.addEventListener('input', debounce(function () { state.wh = null; sync(); loadWh(wh.input.value.trim()); }, 250));
    wh.input.addEventListener('focus', function () { if (state.city && !state.wh) loadWh(wh.input.value.trim()); });
    wh.onPick(function (it) { state.wh = it; sync(); });

    /* Не даємо оформити замовлення з доставкою НП без вибраного відділення */
    function guard(ev) {
      var t = ev.target;
      var isBtn = t && t.closest && t.closest('#do_order_btn');
      if (ev.type === 'click' && !isBtn) return;
      if (ev.type === 'submit' && t !== form) return;
      var np2 = document.getElementById('new_post');
      if (!np2 || !np2.checked || state.wh) return;
      ev.preventDefault(); ev.stopImmediatePropagation();
      err.textContent = state.city ? 'Оберіть відділення або поштомат зі списку' : 'Оберіть місто та відділення Нової пошти зі списку';
      err.style.display = 'block';
      (state.city ? wh.input : city.input).focus();
      city.box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    document.addEventListener('click', guard, true);
    document.addEventListener('submit', guard, true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
