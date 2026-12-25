"""Дані для квізу «Підбір світла» на DoctorDeco: світильники в наявності з власного фіду docs/deco/rozetka_uk.xml.
Вихід docs/np/deco_lights.json: {"t": тип, "u", "n", "p", "i", "b": цоколь, "k": к-сть ламп, "lm": оцінка люменів, "c": колір, "w": ванна/IP44+}."""
import json, re, sys
import xml.etree.ElementTree as ET

TYPES = {  # categoryId сайту → тип у квізі
    'lyustra': {74, 75, 76, 77, 79, 81, 82, 83, 84, 17},
    'stel': {85, 86, 18},
    'tochk': {19, 20, 21, 22, 23},
    'bra': {30, 31, 32, 33, 34, 35, 36, 37, 38},
    'torsher': {39, 88, 89, 90, 91},
    'nastil': {92, 93, 94},
    'vul': {95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 134, 139},
}
BATH = {86, 22, 35, 38}
LM = {'E27': 800, 'E14': 470, 'GU10': 400, 'GU5.3': 400, 'G9': 350, 'G4': 150, 'R7S': 1500, 'GX53': 600, 'E40': 2000}
COL = [('чорн', 'black'), ('біл', 'white'), ('золот', 'gold'), ('латун', 'gold'), ('бронз', 'gold'), ('хром', 'chrome'), ('нікел', 'chrome'),
       ('срібл', 'chrome'), ('дерев', 'wood'), ('горіх', 'wood'), ('дуб', 'wood'), ('сір', 'grey'), ('графіт', 'grey'), ('прозор', 'clear'),
       ('кришт', 'clear'), ('black', 'black'), ('white', 'white'), ('gold', 'gold'), ('brass', 'gold'), ('chrom', 'chrome'), ('wood', 'wood'),
       ('grey', 'grey'), ('бежев', 'beige'), ('коричн', 'wood'), ('зелен', 'color'), ('син', 'color'), ('рожев', 'color')]


def kind(cat):
    for t, s in TYPES.items():
        if cat in s:
            return t
    return None


def main(src, out):
    res = []
    for o in ET.parse(src).iter('offer'):
        try:
            cat = int(o.findtext('categoryId') or 0)
        except ValueError:
            continue
        t = kind(cat)
        if not t or o.get('available') != 'true':
            continue
        par = {p.get('name'): (p.text or '') for p in o.findall('param')}
        name = o.findtext('name') or ''
        src_l = par.get('Джерело світла', '') + ' ' + par.get('Цоколь', '') + ' ' + name
        su = src_l.upper().replace(' ', '')
        base = next((b for b in LM if b.replace('.', '') in su.replace('.', '')), None)
        m = re.search(r'(\d+)\s*[xх×]\s*\d', src_l, re.I) or re.search(r'(\d+)\s*[xх×]\s*(?:E|G|GU|LED)', src_l, re.I)
        k = int(m.group(1)) if m else 1
        k = max(1, min(k, 40))
        mlm = re.search(r'(\d{3,5})\s*(?:лм|lm)', src_l, re.I)
        mw = re.search(r'(?:LED)[^0-9]{0,6}(\d{1,3}(?:[.,]\d)?)\s*W', src_l, re.I) or (None if base else re.search(r'(\d{1,3}(?:[.,]\d)?)\s*W', src_l, re.I))
        if mlm:
            lm = int(mlm.group(1))
        elif base:
            lm = LM[base] * k
        elif mw:
            lm = int(float(mw.group(1).replace(',', '.')) * 90)
        else:
            lm = 0
        txt = (par.get('Колір', '') + ' ' + name).lower()
        c = next((v for kx, v in COL if kx in txt), '')
        ip = re.search(r'IP\s?(\d)(\d)', par.get('Рівень захисту', '') + ' ' + name)
        wet = cat in BATH or (ip and int(ip.group(1) + ip.group(2)) >= 44 and t != 'vul')
        try:
            price = int(float(o.findtext('price') or 0))
        except ValueError:
            continue
        if price <= 0:
            continue
        res.append({'t': t, 'u': o.findtext('url'), 'n': name[:90], 'p': price, 'i': o.findtext('picture') or '',
                    'b': base or ('LED' if 'LED' in su else ''), 'k': k, 'lm': lm, 'c': c, 'w': 1 if wet else 0,
                    'q': int(o.findtext('stock_quantity') or 0)})
    json.dump({'d': res}, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    import collections
    print('lights', len(res), collections.Counter(r['t'] for r in res), 'with lm', sum(1 for r in res if r['lm']))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
