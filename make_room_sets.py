"""Комплекти «Затишок під ключ» для DoctorDeco: кімната × бюджет (Економ/Оптимум/Преміум) з товарів у наявності.
Вхід docs/deco/rozetka_uk.xml → docs/np/deco_rooms.json."""
import json, re, sys
import xml.etree.ElementTree as ET

ROOMS = {
    'liv': ('Вітальня', [
        ('main', 'Люстра', {82, 83, 76, 75, 77, 79, 74, 81}, 1),
        ('bra', 'Бра', {33, 31, 32}, 2),
        ('floor', 'Торшер', {88, 89, 90, 91}, 1),
        ('table', 'Журнальний столик', {124, 125}, 1),
        ('chair', 'Крісло', {54}, 1),
        ('rug', 'Килим', {5}, 1),
        ('wall', 'Картина або дзеркало', {108, 109, 115}, 1),
        ('vase', 'Ваза', {45}, 1),
        ('decor', 'Декор', {43}, 1),
    ]),
    'bed': ('Спальня', [
        ('main', 'Стельовий світильник', {85, 86, 82, 76}, 1),
        ('bra', 'Бра біля ліжка', {33, 31, 32}, 2),
        ('lamp', 'Настільна лампа', {94, 92, 93}, 1),
        ('chair', 'Крісло для читання', {54}, 1),
        ('mirror', 'Дзеркало', {109}, 1),
        ('rug', 'Килим', {5}, 1),
        ('clock', 'Годинник', {112}, 1),
        ('vase', 'Ваза', {45, 146}, 1),
        ('decor', 'Декор', {43}, 1),
    ]),
}
COL = [('чорн', 'black'), ('black', 'black'), ('антрацит', 'black'), ('біл', 'white'), ('white', 'white'), ('золот', 'gold'), ('латун', 'gold'),
       ('бронз', 'gold'), ('gold', 'gold'), ('мідь', 'gold'), ('дерев', 'wood'), ('горіх', 'wood'), ('дуб', 'wood'), ('натурал', 'wood'), ('wood', 'wood'),
       ('сір', 'grey'), ('grey', 'grey'), ('хром', 'grey'), ('нікел', 'grey'), ('срібл', 'grey'), ('бежев', 'white'), ('прозор', 'white')]
SKIP = re.compile(r'компонент|лампа (?:led|e\d|gu)|світлодіодна лампа|трекової', re.I)


def color(txt):
    t = txt.lower()
    return next((v for k, v in COL if k in t), '')


def main(src, out):
    items = []
    for o in ET.parse(src).iter('offer'):
        if o.get('available') != 'true':
            continue
        try:
            cat = int(o.findtext('categoryId') or 0); p = int(float(o.findtext('price') or 0))
        except ValueError:
            continue
        n = o.findtext('name') or ''
        if p <= 0 or SKIP.search(n) or not o.findtext('picture'):
            continue
        par = ' '.join((x.text or '') for x in o.findall('param') if x.get('name') in ('Колір', 'Матеріал', 'Колір корпусу'))
        items.append({'id': int(o.get('id')), 'c': cat, 'n': n[:80], 'p': p, 'u': o.findtext('url'), 'i': o.findtext('picture'),
                      'col': color(par + ' ' + n), 'q': int(o.findtext('stock_quantity') or 0)})
    res = {}
    for rk, (rname, slots) in ROOMS.items():
        room = {'n': rname, 'slots': []}
        for sk, sname, cats, qty in slots:
            pool = sorted([x for x in items if x['c'] in cats], key=lambda x: x['p'])
            if not pool:
                continue
            k = len(pool)
            tiers = []
            for a, b in ((0, .34), (.33, .67), (.66, 1.0)):
                part = pool[int(k * a):max(int(k * a) + 1, int(round(k * b)))]
                part = sorted(part, key=lambda x: -x['q'])[:14]
                tiers.append([x['id'] for x in part])
            room['slots'].append({'k': sk, 'n': sname, 'qty': qty, 't': tiers, 'off': 1 if sk in ('rug', 'clock') or (rk == 'bed' and sk == 'chair') else 0})
        res[rk] = room
    used = {i for r in res.values() for s in r['slots'] for t in s['t'] for i in t}
    res['_items'] = {x['id']: {k: x[k] for k in ('n', 'p', 'u', 'i', 'col')} for x in items if x['id'] in used}
    json.dump(res, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    for rk in ROOMS:
        print(rk, [(s['k'], [len(t) for t in s['t']]) for s in res[rk]['slots']])
    print('items', len(res['_items']))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
