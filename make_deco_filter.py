"""Дані для власних фільтрів DoctorDeco (панель «Фільтри» на сторінках розділів).
Вхід docs/deco/rozetka_uk.xml (товари в наявності) → docs/np/deco_filter.json."""
import json, re, sys
import xml.etree.ElementTree as ET

COL = [('чорн', 'Чорний'), ('black', 'Чорний'), ('антрацит', 'Чорний'), ('графіт', 'Сірий'), ('біл', 'Білий'), ('white', 'Білий'), ('молоч', 'Білий'),
       ('золот', 'Золото / латунь'), ('латун', 'Золото / латунь'), ('бронз', 'Золото / латунь'), ('мідь', 'Золото / латунь'), ('gold', 'Золото / латунь'),
       ('хром', 'Хром / срібло'), ('нікел', 'Хром / срібло'), ('срібл', 'Хром / срібло'), ('сталев', 'Хром / срібло'),
       ('дерев', 'Дерево'), ('горіх', 'Дерево'), ('дуб', 'Дерево'), ('натурал', 'Дерево'), ('wood', 'Дерево'),
       ('сір', 'Сірий'), ('grey', 'Сірий'), ('бежев', 'Бежевий'), ('капучин', 'Бежевий'), ('кремов', 'Бежевий'), ('пісоч', 'Бежевий'),
       ('коричн', 'Коричневий'), ('кав', 'Коричневий'), ('мокко', 'Коричневий'), ('прозор', 'Прозорий'), ('кришт', 'Прозорий'),
       ('зелен', 'Кольоровий'), ('син', 'Кольоровий'), ('блакит', 'Кольоровий'), ('рожев', 'Кольоровий'), ('червон', 'Кольоровий'), ('жовт', 'Кольоровий'),
       ('помаранч', 'Кольоровий'), ('фіолет', 'Кольоровий'),
       # німецькі назви EGLO (до імпорту перекладених назв)
       ('schwarz', 'Чорний'), ('sw/', 'Чорний'), (' sw ', 'Чорний'), ('weiss', 'Білий'), ('ws/', 'Білий'), ('messing', 'Золото / латунь'), ('ms-', 'Золото / латунь'),
       ('kupfer', 'Золото / латунь'), ('chrom', 'Хром / срібло'), ('nickel', 'Хром / срібло'), ('silber', 'Хром / срібло'), ('holz', 'Дерево'), ('grau', 'Сірий'),
       ('braun', 'Коричневий'), ('beige', 'Бежевий'), ('cappuccino', 'Бежевий'), ('klar', 'Прозорий'), ('transp', 'Прозорий'), ('grün', 'Кольоровий'), ('blau', 'Кольоровий')]
LM = {'E27': 800, 'E14': 470, 'GU10': 400, 'GU5.3': 400, 'G9': 350, 'G4': 150, 'R7S': 1500, 'GX53': 600}


def main(src, out):
    r = ET.parse(src).getroot()
    cats = {c.get('id'): (c.get('parentId'), (c.text or '').strip()) for c in r.iter('category')}

    def chain(cid):
        ch = []
        while cid in cats:
            ch.append(cid); cid = cats[cid][0]
        return ch
    try:
        enr = json.load(open('docs/deco/enrich.json', encoding='utf-8')).get('chars', {})
    except Exception:
        enr = {}
    items = []
    for o in r.iter('offer'):
        cid = o.findtext('categoryId') or ''
        ch = chain(cid)
        if not ch:
            continue
        try:
            p = int(float(o.findtext('price') or 0)); po = int(float(o.findtext('price_old') or 0))
        except ValueError:
            continue
        if p <= 0:
            continue
        n = o.findtext('name') or ''
        par = {k: v for k, v in enr.get(o.get('id'), [])}
        par.update({x.get('name'): (x.text or '').strip() for x in o.findall('param')})
        root = cats[ch[-1]][1]
        it = {'n': n[:90], 'u': o.findtext('url'), 'i': o.findtext('picture') or '', 'p': p, 'q': int(o.findtext('stock_quantity') or 0),
              'c': [int(x) for x in ch], 't': cats[cid][1], 'b': o.findtext('vendor') or ''}
        if po > p:
            it['o'] = po
        txt = ' ' + ' '.join([par.get('Колір', ''), par.get('Група кольорів', ''), n]).lower() + ' '
        col = next((v for k, v in COL if k in txt), '')
        if col:
            it['col'] = col
        if root == 'Світло':
            s = par.get('Джерело світла', '') + ' ' + n
            su = s.upper().replace(' ', '').replace('.', '')
            base = next((b for b in LM if b.replace('.', '') in su), 'LED' if 'LED' in su else '')
            m = re.search(r'(\d+)\s*[xх×]\s*(?:\d|E|G|GU|LED)', s, re.I)
            k = max(1, min(int(m.group(1)), 40)) if m else 1
            mlm = re.search(r'(\d{3,5})', par.get('Світловий потік', ''))
            lm = int(mlm.group(1)) if mlm else (LM.get(base, 0) * k)
            if base:
                it['base'] = base
            it['k'] = k
            if lm:
                it['m2'] = round(lm / 150)   # ~150 лм на м² для житлової кімнати
            ip = re.search(r'IP\s?(\d\d)', par.get('Рівень захисту', '') + ' ' + n)
            if ip:
                it['ip'] = int(ip.group(1))
            kel = re.search(r'(\d{4})', par.get('Кольорова температура', '') + ' ' + (re.search(r'\d{4}\s?K', n) or [''])[0])
            if kel:
                it['kel'] = int(kel.group(1))
            if re.search(r'дим|dimm', par.get('Технічні особливості', '') + ' ' + n, re.I):
                it['dim'] = 1
            if re.search(r'пульт', par.get('Технічні особливості', '') + ' ' + n, re.I):
                it['rc'] = 1
        else:
            mat = par.get('Матеріал столешниці') or par.get('Матеріал оббивки') or par.get('Матеріал') or ''
            if mat:
                it['mat'] = mat.split(',')[0].strip().capitalize()[:30]
            if re.search(r'розкладн', n + ' ' + cats[cid][1], re.I) or par.get('Механізм'):
                it['ext'] = 1
        items.append(it)
    json.dump({'d': items, 'cats': {k: v[1] for k, v in cats.items()}}, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print('filter items', len(items))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
