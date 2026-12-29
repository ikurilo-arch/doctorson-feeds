#!/usr/bin/env python3
"""llms.txt і llms-full.txt для doctorson.com.ua і doctordeco.com.ua (стандарт llmstxt.org).

python3 make_llms.py son docs/rozetka_uk.xml docs/llms/son
python3 make_llms.py deco docs/rozetka_uk.xml docs/llms/deco
(об'єднаний фід: ціни вже в гривнях; сайт визначається за адресою товару)

Моделі групуються (розміри однієї моделі — один рядок), ціни «від … до …», тільки товари з ціною.
"""
import collections
import datetime
import html
import os
import re
import sys
import xml.etree.ElementTree as ET

SIZE_RE = re.compile(r'\s*\d{2,3}\s*[×xхX*]\s*\d{2,3}(\s*см)?\s*$')

SITES = {
    'son': {
        'host': 'https://doctorson.com.ua',
        'title': 'Doctor Son — ортопедичні матраци, подушки, топери та ліжка',
        'summary': 'Інтернет-магазин матраців у Києві. Офіційний дилер Lordflex\'s (Італія), Karibian Descanso (Іспанія), '
                   'FDM, Silence, EMM Ukraine, BRN, JBM. Доставка по всій Україні, оплата частинами monobank до 6 платежів.',
        'facts': [
            'Продаж онлайн, доставка Новою поштою по всій Україні; відправка в робочий день до 14:00 — того ж дня.',
            'Телефон: +38 (050) 403 33 44 (дзвінки, Viber, Telegram).',
            'Оплата: карткою, накладеним платежем, частинами monobank до 6 платежів.',
            'Гарантія виробника: Lordflex\'s — 10 років, Karibian Descanso — 3 роки, FDM, Silence, BRN, JBM — 2 роки, EMM — від 18 місяців до 5 років залежно від моделі.',
            'Безкоштовна консультація з підбору матраца за вагою, зростом і позою сну.',
        ],
        'pages': [
            ('Пружинні матраци', '/uk/catalog/prughinnye-matrasy'),
            ('Безпружинні матраци', '/uk/catalog/matrasy-iz-waterform'),
            ('Матраци з латексу', '/uk/catalog/matrasy-iz-lateksa'),
            ('Топери', '/uk/catalog/topperi'),
            ('Подушки', '/uk/catalog/podushki'),
            ('Ліжка', '/uk/catalog/krovati'),
            ('Каркаси-решітки', '/uk/catalog/reshetki'),
            ('Аксесуари', '/uk/catalog/aksessuary'),
            ('Таблиця навантаження матраців', '/uk/tablica-nesuschey-sposobonosti'),
            ('Оплата і доставка', '/uk/oplata-i-dostavka'),
            ('Гарантія та повернення', '/uk/garantiya-i-vozvrat'),
            ('Відгуки покупців', '/uk/reviews'),
            ('Контакти', '/uk/contacts'),
        ],
        'only_cats': None,
    },
    'deco': {
        'host': 'https://doctordeco.com.ua',
        'title': 'Doctor Deco — меблі, освітлення та декор',
        'summary': 'Інтернет-магазин меблів, світильників і декору для дому. Офіційний дилер EGLO, Schuller, Adriani & Rossi, '
                   'Laskasas, Domkapa, Celesti, Studio Glass та інших брендів. Доставка по всій Україні.',
        'facts': [
            'Продаж лише онлайн, шоурумів немає; доставка по всій Україні.',
            'Телефон: +38 (050) 403 33 44.',
            'Офіційний дилер брендів; товари в наявності на складі в Києві та під замовлення.',
            'Безкоштовний розрахунок освітлення для квартири чи будинку; монтаж — платно.',
            'Оплата карткою, частинами monobank.',
        ],
        'pages': [
            ('Про компанію', '/uk/about'),
            ('Оплата і доставка', '/uk/oplata-i-dostavka'),
            ('Контакти', '/uk/contacts'),
            ('Світильники EGLO', '/uk/eglo'),
        ],
        'only_cats': None,
    },
}


def txt(s, n=None):
    s = html.unescape(re.sub(r'<[^>]+>', ' ', html.unescape(s or '')))
    s = re.sub(r'\s+', ' ', s).strip()
    if n and len(s) > n:
        s = s[:n].rsplit(' ', 1)[0].rstrip(',.;:') + '…'
    return s


def money(v):
    return f'{int(round(v)):,}'.replace(',', ' ')


def main(site, src, outdir):
    cfg = SITES[site]
    root = ET.parse(src).getroot()
    cats = {c.get('id'): (c.text or '').strip() for c in root.iter('category')}
    parent = {c.get('id'): c.get('parentId') for c in root.iter('category')}

    def top_cat(cid):
        seen = 0
        while parent.get(cid) and parent.get(cid) in cats and seen < 6:
            p = parent[cid]
            if parent.get(p) is None or parent.get(p) not in cats:
                return cats.get(cid, '')
            cid, seen = p, seen + 1
        return cats.get(cid, '')

    groups = collections.OrderedDict()
    for o in root.iter('offer'):
        try:
            price = float(o.findtext('price') or 0)
        except ValueError:
            price = 0
        if price <= 0:
            continue
        name = txt(o.findtext('name_ua') or o.findtext('name'))
        url = (o.findtext('url') or '').strip()
        if not name or not url.startswith(cfg['host']):
            continue
        model = SIZE_RE.sub('', name).strip()
        g = groups.setdefault((top_cat(o.findtext('categoryId') or ''), model), {
            'url': url, 'brand': txt(o.findtext('vendor')), 'prices': [], 'sizes': [], 'avail': False,
            'params': collections.OrderedDict(), 'desc': ''})
        g['prices'].append(price)
        m = re.search(r'(\d{2,3})\s*[×xхX*]\s*(\d{2,3})', name)
        if m:
            g['sizes'].append(m.group(1) + '×' + m.group(2))
        if o.get('available') == 'true':
            g['avail'] = True
        for p in o.findall('param'):
            k, v = txt(p.get('name')), txt(p.text, 80)
            if k and v and len(g['params']) < 10 and not re.search(r'(?i)розмір|ширин|довжин|код|артикул|штрих', k):
                g['params'].setdefault(k, v)
        if not g['desc']:
            g['desc'] = txt(o.findtext('description'), 500)

    if site == 'deco':  # 16 тис. позицій: у llms.txt лише те, що є в наявності
        groups = collections.OrderedDict((k, v) for k, v in groups.items() if v['avail'])

    by_cat = collections.OrderedDict()
    for (cat, model), g in groups.items():
        by_cat.setdefault(cat or 'Інше', []).append((model, g))

    today = datetime.date.today().isoformat()
    head = [f'# {cfg["title"]}', '', f'> {cfg["summary"]}', '']
    head += ['Ключові факти:'] + [f'- {f}' for f in cfg['facts']] + ['']
    head += [f'Оновлено: {today}. Ціни в гривнях, актуальні на дату оновлення; точну ціну та наявність показує сторінка товару.', '']
    head += ['## Основні сторінки', ''] + [f'- [{t}]({cfg["host"]}{u})' for t, u in cfg['pages']] + ['']

    def line(model, g, full):
        lo, hi = min(g['prices']), max(g['prices'])
        pr = f'{money(lo)} грн' if lo == hi else f'від {money(lo)} до {money(hi)} грн'
        bits = [b for b in [g['brand'], pr, ('в наявності' if g['avail'] else 'під замовлення')] if b]
        sz = sorted(set(g['sizes']), key=lambda s: [int(x) for x in s.split('×')])
        if sz:
            bits.append('розміри: ' + ', '.join(sz[:12]) + (' та ін.' if len(sz) > 12 else ''))
        s = f'- [{model}]({g["url"]}): ' + '; '.join(bits)
        if full:
            if g['params']:
                s += '\n  ' + '; '.join(f'{k}: {v}' for k, v in g['params'].items())
            if g['desc']:
                s += '\n  ' + g['desc']
        return s

    os.makedirs(outdir, exist_ok=True)
    for fname, full in (('llms.txt', False), ('llms-full.txt', True)):
        out = list(head)
        for cat, items in by_cat.items():
            items.sort(key=lambda x: (not x[1]['avail'], x[0]))
            if not full and site == 'deco':
                items = items[:60]
            out += [f'## {cat}', ''] + [line(m, g, full) for m, g in items] + ['']
        if not full:
            out += ['## Optional', '', f'- [Повний каталог з характеристиками]({cfg["host"]}/llms-full.txt)', '']
        open(os.path.join(outdir, fname), 'w', encoding='utf-8').write('\n'.join(out))
        print(site, fname, sum(len(v) for v in by_cat.values()), 'моделей', os.path.getsize(os.path.join(outdir, fname)) // 1024, 'КБ')


if __name__ == '__main__':
    main(*sys.argv[1:4])
