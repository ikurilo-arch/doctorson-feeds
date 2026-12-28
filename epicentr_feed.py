"""XML-фід для маркетплейсу Епіцентр (матраци й подушки) з кодами характеристик.

Джерела: docs/rozetka_uk.xml (зібраний фід з характеристиками), docs/np/compare.json
(висота, навантаження, жорсткість, гарантія, країна по моделях), epicentr/ref.json
(довідник значень Епіцентру: набори атрибутів 177 «Матраци» і 760 «Подушки»).
Формат — за інструкцією supportm.epicentrk.ua/xmlfayl/.

Запуск: python3 epicentr_feed.py docs/rozetka_uk.xml docs/epicentr_uk.xml
"""
import datetime
import html
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
REF = json.load(open(os.path.join(HERE, "epicentr", "ref.json"), encoding="utf-8"))

# "set" — id набору в довіднику (файл export-attribute-set_177), "set_code" — код набору для XML: як у прикладі
# Епіцентру збігається з кодом категорії (з 177 кабінет показав категорію «Планшети», id 177 у дереві).
# Код кінцевої категорії Епіцентру. Заповнюється, коли відомий (дерево категорій, стовпчик G).
# Поки None — у фід іде лише attribute_set, категорію Епіцентр бере з нього.
SETS = {
    "mattress": {"set": "177", "set_code": "1725", "set_name": "Матраци", "cat": "1725", "cat_name": "Матраци"},
    "pillow": {"set": "760", "set_code": "1740", "set_name": "Подушки", "cat": "1740", "cat_name": "Подушки"},
}
ROZ_CAT = {"Безпружинні матраци": "mattress", "Пружинні матраци": "mattress", "Топери": "mattress",
           "Подушки": "pillow"}
BRAND = {"lordflex's": "Lordflex’s", "lordflex’s": "Lordflex’s", "karibian descanso": "Karibian Descanso",
         "silence": "SILENCE", "fdm": "FDM", "brn": "BRN", "jbm": "JBM", "emm": "ЕММ", "emm ukraine": "ЕММ",
         "емм": "ЕММ", "сонлайн": "Сонлайн"}
COUNTRY = {"Україна": "Україна", "Італія": "Італія", "Туреччина": "Туреччина", "Іспанія": "Іспанія",
           "Китай": "Китай"}
BRAND_COUNTRY = {"karibian": "Іспанія", "fdm": "Україна", "visco": "Україна", "silence": "Україна", "emm": "Україна",
                 "сонлайн": "Україна", "lordflex": "Італія"}
BRAND_WARRANTY = {"emm": 1, "fdm": 2, "visco": 2, "silence": 2, "karibian": 3, "lordflex": 10, "brn": 2, "jbm": 2}
ALLOWED_TAGS = ("p", "br", "b", "ul", "li", "table", "tr", "td")


def opt(kind, code, value):
    """(paramcode, назва, valuecode, value) якщо значення є в довіднику, інакше None."""
    a = REF[SETS[kind]["set"]].get(code)
    if not a or value is None:
        return None
    v = a["opts"].get(value)
    return (code, a["name"], v, value) if v else None


def clean_html(s):
    s = re.sub(r"<(/?)(strong)>", r"<\1b>", s or "")
    s = re.sub(r"<(/?)h[1-6][^>]*>", lambda m: "</p>" if m.group(1) else "<p>", s)
    s = re.sub(r"<(?!/?(?:%s)\b)[^>]*>" % "|".join(ALLOWED_TAGS), "", s)
    s = re.sub(r"<(%s)\s[^>]*>" % "|".join(ALLOWED_TAGS), r"<\1>", s)
    return s.strip()[:12000]


def num(s):
    m = re.search(r"\d+(?:[.,]\d+)?", s or "")
    return float(m.group().replace(",", ".")) if m else None


def fmt_cm(x):
    return (f"{x:g}".replace(".", ",") + " см") if x else None


def snap(code, x, unit, down=False):
    """Найближче значення з довідника Епіцентру (навантаження — не більше заявленого)."""
    if not x:
        return None
    vals = []
    for k in REF["177"][code]["opts"]:
        mm = re.search(r"([\d,]+)", k)
        if mm and k.endswith(unit.strip()):
            vals.append((float(mm.group(1).replace(",", ".")), k))
    if down:
        vals = [v for v in vals if v[0] <= x] or vals
    return min(vals, key=lambda v: abs(v[0] - x))[1] if vals else None


def months(n):
    n = int(n)
    if n % 10 == 1 and n % 100 != 11:
        return f"{n} місяць"
    if n % 10 in (2, 3, 4) and n % 100 not in (12, 13, 14):
        return f"{n} місяці"
    return f"{n} місяців"


def load_compare():
    try:
        c = json.load(open(os.path.join(HERE, "docs", "np", "compare.json"), encoding="utf-8"))
    except Exception:
        return {}
    by_id = {}
    for m in c.get("m", {}).values():
        for row in m.get("s", {}).values():
            by_id[str(row[0])] = m
    return by_id


# Дані від Ігоря 28.12.2026 (на сайті їх немає): висота / жорсткість сторін
MATTRESS_FIX = {
    "aveline": {"h": 24, "f1": "середній", "f2": "м'який", "two": True},
    "visco top": {"h": 5},
    "riviera prime": {"f1": "середній"},
    "exuberant": {"h": 26, "f1": "середній"},
}


def mattress_params(o, p, m):
    out = []
    _nm = (o.findtext("name") or "").lower()
    fix = next((v for k, v in MATTRESS_FIX.items() if k in _nm), {})
    t = (p.get("Тип матраца") or "").lower()
    spring = "пружин" in t and "безпружин" not in t
    if m.get("t") and not t:
        spring = m["t"] == "spring"
    out.append(opt("mattress", "16948", "пружинний" if spring else "безпружинний"))
    blk = (p.get("Тип пружинного блоку") or m.get("pk") or "").lower()
    out.append(opt("mattress", "16949", ("Bonnell" if ("залежн" in blk and "незалежн" not in blk) or "bonnel" in blk
                                         else "Pocket Spring") if spring else "немає"))
    if spring:
        out.append(opt("mattress", "4209", "на залежних пружинах" if "bonnel" in blk or ("залежн" in blk and "незалежн" not in blk)
                       else "Pocket"))  # «на незалежних пружинах» Епіцентр прибрав з довідника
    cat = p.get("_cat", "")
    out.append(opt("mattress", "16942", "топпер" if cat == "Топери" else "класичний"))
    w, l = num(p.get("Ширина")), num(p.get("Довжина"))
    if w and l:
        out.append(opt("mattress", "16944", fmt_cm(w)))
        out.append(opt("mattress", "16945", fmt_cm(l)))
        out.append(opt("mattress", "3997", f"{w:g}x{l:g}"))
        out.append(opt("mattress", "10375", "односпальний" if w <= 90 else "полуторний" if w <= 120 else "двоспальний"))
    dtx = re.sub(r"<[^>]+>", " ", o.findtext("description") or "").lower()
    dh = re.search(r"висот\w*\s*(?:—|-|:)?\s*(\d{1,2})\s*см", dtx)
    dl = re.search(r"(?:навантаж\w*[^0-9.]{0,30}|до\s)(\d{2,3})\s*кг", dtx)
    h = num(p.get("Висота матраца")) or num(p.get("Товщина")) or m.get("h") or (int(dh.group(1)) if dh else None) or fix.get("h")
    out.append(opt("mattress", "16946", fmt_cm(h) if opt("mattress", "16946", fmt_cm(h)) else snap("16946", h, " см")))
    load = m.get("l") or num(p.get("Максимальне навантаження на спальне місце")) or (int(dl.group(1)) if dl else None)
    if load and load < 999:
        out.append(opt("mattress", "16947", snap("16947", load, " кг", down=True)))
    f = (p.get("Жорсткість матраца") or "").lower()
    if not f:
        fm = re.search(r"(м[’'`]як\w*|середн\w* жорстк\w*|жорстк\w*)", dtx)
        f = fm.group(1) if fm else ""
    if not f and m.get("f"):
        f = {"soft": "м'як", "medium": "середн", "firm": "жорстк"}.get(m["f"][0], "")
    side = "жорсткий" if "жорстк" in f and "середньо" not in f else "м'який" if "м'як" in f or "м’як" in f else "середній" if f else None
    if fix.get("f1"):
        side = fix["f1"]
    out.append(opt("mattress", "16957", side))
    feats = (p.get("Особливості") or "").lower()
    ft = m.get("ft") or []
    two = "двосторон" in feats or "two_sided" in ft or fix.get("two", False)
    out.append(opt("mattress", "16950", "так" if two else "ні"))
    out.append(opt("mattress", "16956", "двухстороння" if two else "одностороння"))
    if side:   # Епіцентр вимагає сторону 2 і для односторонніх (25.12.2026) — та сама жорсткість
        out.append(opt("mattress", "16958", fix.get("f2") or side))
    out.append(opt("mattress", "16973", "так" if ("знімн" in feats or "removable" in ft) else "ні"))
    z = p.get("Кількість зон") or ""
    out.append(opt("mattress", "16959", z.strip() or "1"))   # зон не вказано — суцільна (1 зона)
    fill = " ".join([p.get("Наповнювач") or "", " ".join(m.get("mt") or []) if isinstance(m.get("mt"), list) else (m.get("mt") or "")]).lower()
    for key, code in ((("латекс",), "16961"), (("кокос",), "16960"), (("memory", "пам'ят", "пам’ят", "мемор"), "16963"),
                      (("hr", "високоеласт"), "16964"), (("піна", "пінопол", "поролон", "ппу", "foam"), "16962"),
                      (("вовн",), "16966"), (("холофайб", "холлофайб"), "16968")):
        # обов'язкові так/ні: явне «ні», коли матеріалу немає (інакше картка «заповнена частково»)
        out.append(opt("mattress", code, "так" if any(k in fill for k in key) else "ні"))
    out.append(opt("mattress", "16967", "так" if ("бавовн" in fill or "cotton" in fill) else "ні"))
    nm = (o.findtext("name") or "").lower()
    out.append(opt("mattress", "16954", "так" if ("рулон" in nm or "roll" in nm or "скруч" in nm) else "ні"))
    txt = ((p.get("Матеріал чохла") or "") + " " + (o.findtext("description") or "")).lower()
    cover = next((v for k, v in (("стретч-жакард", "стретч-жакард"), ("подвійн", "подвійний жакард"), ("жакард", "жакард"),
                                 ("алое", "стретч з алое вера"), ("віскоз", "стретч із віскозою"), ("трикотаж", "трикотаж"),
                                 ("стрейч", "стретч"), ("стретч", "стретч"), ("бамбук", "бамбук"), ("льон", "льон"),
                                 ("бавовн", "бавовна"), ("мікрофібр", "мікрофібра")) if k in txt), "трикотаж")
    out.append(opt("mattress", "4944", cover))
    # нові обов'язкові поля набору 177 (довідник 25.12.2026)
    out.append(opt("mattress", "16965", "так" if any(k in txt or k in fill for k in ("повст", "войлок", "фетр")) else "ні"))
    out.append(opt("mattress", "16970", "так" if ("синтепон" in txt or "синтепон" in fill) else "ні"))
    out.append(opt("mattress", "16971", "так" if any(k in txt for k in ("зима-літо", "зима/літо", "зима – літо", "літо-зима")) else "ні"))
    out.append(opt("mattress", "16969", "так" if ("сизал" in txt or "сизал" in fill) else "ні"))
    out.append(opt("mattress", "16951", "так" if "twin" in txt else "ні"))
    out.append(opt("mattress", "16952", "ні"))
    out.append(opt("mattress", "16953", "ні"))
    out.append(opt("mattress", "16955", "ні"))
    out.append(opt("mattress", "16972", "так" if "вологостійк" in txt else "ні"))
    rolled = "рулон" in nm or "roll" in nm or "скруч" in nm
    out.append(opt("mattress", "16974", "вакуумне пакування" if rolled else "політеленовий пакет"))
    col = (p.get("Колір") or "").lower()
    out.append(opt("mattress", "12097", next((c for c in ("сірий", "бежевий", "чорний", "синій") if c[:3] in col), "білий")))
    base_col = next((c for c in ("сірий", "бежевий", "чорний", "синій") if c[:3] in col), "білий")
    out.append(opt("mattress", "78", base_col) or opt("mattress", "78", "білий"))
    out.append(opt("mattress", "14195", "14 днів з дня покупки"))
    out.append(opt("mattress", "16278", "ні"))
    kid = "дит" in (p.get("Призначення") or "").lower()
    out.append(opt("mattress", "16943", "для дітей" if kid else "для дорослих"))
    out.append(opt("mattress", "4739", "ортопедичний"))
    out.append(opt("mattress", "1120", "для ліжка"))
    g = num(p.get("Гарантія")) or m.get("w")
    if g:
        out.append(opt("mattress", "10159", months(g)))
    return out


def pillow_params(o, p, m):
    out = []
    name = (o.findtext("name") or "").lower()
    size = (p.get("Розмір подушки") or "").replace("х", "x").replace(" ", "")
    out.append(opt("pillow", "3977", size))
    kind = "ортопедична" if "ортопед" in name else "анатомічна" if any(k in name for k in ("memory", "анатом", "ergo", "contour", "wave", "хвил")) else "класична"
    out.append(opt("pillow", "4752", kind))
    if "хвил" in name or "wave" in name:
        out.append(opt("pillow", "5358", "хвиля"))
    else:
        out.append(opt("pillow", "5358", "прямокутна"))
    out.append(opt("pillow", "2868", "для дорослих"))
    f = (p.get("Жорсткість") or "").lower()
    out.append(opt("pillow", "4073", "жорстка" if "жорстк" in f else "м’яка" if "м'як" in f or "м’як" in f else "середня" if f else None))
    descr = (o.findtext("description") or "").lower() + " " + name + " " + (p.get("Наповнювач") or "").lower()
    for key, val in ((("memory", "пам'ят", "пам’ят", "мемор"), "Memory foam"), (("латекс",), "латекс"),
                     (("гел",), "гель"), (("пух",), "пух"), (("вовн",), "вовна"), (("холофайб", "холлофайб"), "холофайбер")):
        if any(k in descr for k in key):
            out.append(opt("pillow", "4984", val))
            break
    # обов'язкові поля набору 760 (довідник 25.12.2026)
    if not any(x and x[0] == "4073" for x in out):
        fm = re.search(r"(м[’'`]як|жорстк|середн)", descr)
        out.append(opt("pillow", "4073", {"м": "м’яка", "ж": "жорстка", "с": "середня"}[fm.group(1)[0]] if fm else "середня"))
    filler = ("гелевий" if "гел" in descr else "пінополіуретан" if any(k in descr for k in ("memory", "пам'ят", "пам’ят", "піна", "латекс"))
              else "вовняний" if "вовн" in descr else "пухо-перовий" if "пух" in descr else "синтетичний")
    out.append(opt("pillow", "3978", filler))
    out.append(opt("pillow", "4815", "низька (м`яка)" if "низьк" in descr else "висока (пружна)" if "висок" in descr else "середня"))
    cover = next((v for k, v in (("тенсел", "тенсель"), ("бамбук", "бамбук"), ("віскоз", "віскоза"), ("мікрофібр", "мікрофібра"),
                                 ("бавовн", "бавовна"), ("cotton", "бавовна"), ("поліест", "поліестер")) if k in descr), "поліестер")
    out.append(opt("pillow", "4944", cover))
    out.append(opt("pillow", "2417", "так" if "знімн" in descr else "ні"))
    out.append(opt("pillow", "12097", "білий"))
    out.append(opt("pillow", "4826", "однотонний"))
    out.append(opt("pillow", "5344", "пакет"))
    out.append(opt("pillow", "14195", "14 днів з дня покупки"))
    out.append(opt("pillow", "16278", "ні"))
    return out


def package(kind, p, m):
    """Габарити й вага з упаковкою (обов'язкові в Епіцентрі). Оцінка за розміром товару:
    матрац — площа × висота × ~0,5 кг/(м²·см) (160×200×25 ≈ 40 кг); подушка — 15 см, 1,5 кг."""
    if kind == "mattress":
        w, l = num(p.get("Ширина")), num(p.get("Довжина"))
        h = num(p.get("Висота матраца")) or num(p.get("Товщина")) or m.get("h") or 22
        if not (w and l):
            return []
        kg = max(3.0, w * l / 10000 * h * 0.5)
        return [("width", "Ширина", int(w * 10)), ("length", "Глибина", int(l * 10)),
                ("height", "Висота", int(h * 10 + 20)), ("weight", "Вага", int(round(kg, 1) * 1000))]
    size = re.findall(r"\d+", p.get("Розмір подушки") or "")
    w, l = (int(size[0]), int(size[1])) if len(size) >= 2 else (50, 70)
    return [("width", "Ширина", w * 10), ("length", "Глибина", l * 10), ("height", "Висота", 150), ("weight", "Вага", 1500)]


def build(src, dst):
    root = ET.parse(src).getroot()
    cats = {c.get("id"): (c.text or "").strip() for c in root.iter("category")}
    cmp = load_compare()
    stamp = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=2)
    out = ['<?xml version="1.0" encoding="UTF-8"?>', f'<yml_catalog date="{stamp:%Y-%m-%d %H:%M}">', "<offers>"]
    stats = {"offers": 0, "params": 0, "skipped_cat": 0, "no_brand": 0}
    for o in root.iter("offer"):
        oid = o.get("id") or ""
        cname = cats.get(o.findtext("categoryId"), "")
        kind = ROZ_CAT.get(cname)
        if not kind or not oid.isdigit():
            stats["skipped_cat"] += 1
            continue
        p = {pp.get("name"): (pp.text or "").strip() for pp in o.findall("param")}
        p["_cat"] = cname
        m = cmp.get(oid, {})
        S = SETS[kind]
        params = mattress_params(o, p, m) if kind == "mattress" else pillow_params(o, p, m)
        vendor = (o.findtext("vendor") or m.get("b") or "").strip()
        params.append(opt(kind, "brand", BRAND.get(vendor.lower().replace("’", "'"), BRAND.get(vendor.lower()))))
        if not params[-1]:
            stats["no_brand"] += 1
        vl = vendor.lower()
        country = p.get("Країна-виробник") or m.get("c") or next((c for b, c in BRAND_COUNTRY.items() if b in vl), None)
        if not any(x and x[0] == "10159" for x in params):   # гарантія виробника (Ігор, 23.12.2026)
            yrs = next((y for b, y in BRAND_WARRANTY.items() if b in vl or b in (o.findtext("name") or "").lower()), None)
            if yrs:
                params.append(opt(kind, "10159", months(yrs * 12)))
        params.append(opt(kind, "country_of_origin", COUNTRY.get(country)))
        params.append(opt(kind, "measure", "шт."))
        params = [x for x in params if x]
        avail = (o.get("available") == "true")
        qty = o.findtext("stock_quantity")
        pics = [re.sub(r"/storage/market/small/", "/storage/market/big/", x.text.strip()) for x in o.findall("picture") if x.text]
        name = o.findtext("name_ua") or o.findtext("name") or ""
        descr = clean_html(o.findtext("description_ua") or o.findtext("description") or "")
        e = html.escape
        out.append(f'<offer id="{oid}" available="{"true" if avail else "false"}">')
        out.append(f"<price>{e(o.findtext('price') or '')}</price>")
        po = o.findtext("price_old")
        if po and num(po) and num(po) > num(o.findtext("price") or "0"):
            out.append(f"<price_old>{e(po)}</price_old>")
        out.append(f"<availability>{'in_stock' if avail else 'out_of_stock'}</availability>")
        if S["cat"]:
            out.append(f'<category code="{S["cat"]}">{e(S["cat_name"])}</category>')
        if pics:
            out.append(f"<picture>{e(', '.join(pics[:10]))}</picture>")
        out.append(f'<name lang="ua">{e(name[:150])}</name>')
        out.append(f'<description lang="ua"><![CDATA[{descr}]]></description>')
        out.append(f'<attribute_set code="{S["set_code"]}">{e(S["set_name"])}</attribute_set>')
        for code, pname, vcode, val in params:
            out.append(f'<param paramcode="{code}" name="{e(pname)}" valuecode="{e(vcode)}">{e(val)}</param>')
        out.append('<param paramcode="ratio" name="Мінімальна кратність товару"><![CDATA[1]]></param>')
        for code, pname, val in package(kind, p, m):
            out.append(f'<param paramcode="{code}" name="{pname}"><![CDATA[{val}]]></param>')
        if kind == "mattress":
            kg = next((v for c, _, v in package(kind, p, m) if c == "weight"), 0) / 1000
            if kg:  # «Вага» товару (кг) — вага з упаковкою мінус ~1 кг
                out.append(f'<param paramcode="762" name="Вага"><![CDATA[{max(1.0, round(kg - 1, 1))}]]></param>')
        out.append("</offer>")
        stats["offers"] += 1
        stats["params"] += len(params)
    # товари, що зникли з фіду (закінчились), лишаємо з «немає в наявності», щоб Епіцентр їх не продавав
    seen = {l.split('"')[1] for l in out if l.startswith("<offer id=")}
    try:
        known_ids = set(json.load(open(os.path.join(HERE, "epicentr", "known_ids.json"), encoding="utf-8")))
    except Exception:
        known_ids = set()
    if os.path.exists(dst):
        prev = open(dst, encoding="utf-8").read()
        for m_ in re.finditer(r'<offer id="(\d+)"[^>]*>(.*?)</offer>', prev, flags=re.S):
            if m_.group(1) in seen or m_.group(1) in known_ids or "<name" not in m_.group(2):
                continue  # короткі записи без назви Епіцентр не приймає — їх перебудуємо нижче
            body = re.sub(r"<availability>.*?</availability>", "<availability>out_of_stock</availability>", m_.group(2))
            body = re.sub(r"\s*<stock_quantity>\d+</stock_quantity>", "", body)
            out.append(f'<offer id="{m_.group(1)}" available="false">{body}</offer>')
            stats["kept_out_of_stock"] = stats.get("kept_out_of_stock", 0) + 1
    # картки, що вже є в кабінеті Епіцентру (експорт 24.12.2026), але яких у нас немає в наявності
    try:
        known = json.load(open(os.path.join(HERE, "epicentr", "known_ids.json"), encoding="utf-8"))
    except Exception:
        known = {}
    try:
        names = json.load(open(os.path.join(HERE, "epicentr", "known_names.json"), encoding="utf-8"))
    except Exception:
        names = {}
    CAT_NAMES = {"1725": "Матраци", "1740": "Подушки", "1785": "Наматрацники", "1731": "Ковдри"}
    seen = {l.split('"')[1] for l in out if l.startswith("<offer id=")}
    for kid, kprice in known.items():
        if kid in seen or not kprice:
            continue
        km = names.get(kid) or {}
        extra = ""
        if km.get("c"):
            extra += f'<category code="{km["c"]}">{e(CAT_NAMES.get(km["c"], ""))}</category>'
        if km.get("p"):
            extra += f"<picture>{e(km['p'])}</picture>"
        if km.get("n"):
            extra += f'<name lang="ua">{e(km["n"][:150])}</name>'
        out.append(f'<offer id="{html.escape(kid)}" available="false"><price>{kprice:g}</price>'
                   f"<availability>out_of_stock</availability>{extra}</offer>")
        stats["known_out_of_stock"] = stats.get("known_out_of_stock", 0) + 1
    out += ["</offers>", "</yml_catalog>"]
    with open(dst, "w", encoding="utf-8") as f:
        f.write("\n".join(out) + "\n")
    return stats


if __name__ == "__main__":
    print(build(sys.argv[1], sys.argv[2]))
