"""Світильники DoctorDeco для Епіцентру: дописує їх у docs/epicentr_uk.xml (той самий кабінет, що й Doctor Son).

Джерело — docs/rozetka_uk.xml (D-товари з очищеними назвами й характеристиками). Коди характеристик —
epicentr/ref_light.json (довідники значень Епіцентру, 26.12.2026), ключ — код категорії з дерева категорій
(epicentr/tree.csv): 5627 Люстри, 5628 Бра, 5621 Торшери, 5620 Настільні лампи, 5912 Стельові, 5891 Точкові.
У Епіцентру код набору атрибутів = код категорії (перевірено на матрацах 1725).

Запуск (після epicentr_feed.py): python3 epicentr_deco.py docs/rozetka_uk.xml docs/epicentr_uk.xml
"""
import html
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
REF = json.load(open(os.path.join(HERE, "epicentr", "ref_light.json"), encoding="utf-8"))
REF.update(json.load(open(os.path.join(HERE, "epicentr", "ref_furn.json"), encoding="utf-8")))
# Бра (набір 1561): обов'язкові «Матеріал плафонів і підвісок» і «Колір виробу» — довідник значень у Епіцентру спільний
# для атрибута, тож беремо значення з інших категорій світла (налаштування атрибутів, скрін Ігоря 27.12.2026)
for _code in ("6065", "3361"):
    _u = {}
    for _c in ("5627", "5912", "5621", "5620"):
        if _code in REF[_c]:
            _u.setdefault("name", REF[_c][_code]["name"]); _u.setdefault("type", REF[_c][_code]["type"])
            _u.setdefault("opts", {}).update(REF[_c][_code]["opts"])
    REF["5628"].setdefault(_code, _u)
NAMES = {"5627": "Люстри", "5628": "Бра", "5621": "Торшери", "5620": "Настільні лампи",
         "5912": "Стельові світильники", "5891": "Точкові світильники",
         "387": "Кухонні стільці", "4244": "Обідні столи", "4245": "Журнальні столики", "5336": "М'які крісла",
         "7195": "Банкетки", "9738": "Консольні столики", "4264": "Дзеркала настінні", "2329": "Килими",
         "1778": "Годинники настінні"}
FURN = {"387", "4244", "4245", "5336", "7195", "9738", "4264", "2329", "1778"}
# шлях категорії у фіді Rozetka → категорія Епіцентру; вуличне, трекове, підсвічування — поки ні
ROZ = [("Світло/Люстри", "5627"), ("Світло/Бра/Підсвіч", None), ("Світло/Бра/Декоративне підсвіч", None),
       ("Світло/Бра", "5628"), ("Світло/Торшери", "5621"), ("Світло/Настільні лампи", "5620"),
       ("Світло/Світильник стельовий", "5912"), ("Світло/Точечні ліхтарики", "5891"),
       ("Меблі/Стільці", "387"), ("Меблі/Обідні столи", "4244"), ("Меблі/Журнальні столики", "4245"),
       ("Меблі/Крісла", "5336"), ("Меблі/Пуфи та банкетки/Банкетки", "7195"), ("Меблі/Консолі", "9738"),
       ("Аксесуари/Дзеркала", "4264"), ("Килими", "2329"), ("Аксесуари/Годинники", "1778")]
BRAND = {"nicolas": "Nicolas", "ohra": "Ohra Home", "eglo": "Eglo", "ideal lux": "Ideal Lux", "tk lighting": "TK Lighting", "azzardo": "AZzardo",
         "zuma line": "Zuma Line", "nowodvorski": "Nowodvorski", "mantra": "Mantra", "faro": "Faro", "kanlux": "Kanlux"}
COUNTRY = {"eglo": "Австрія", "ideal lux": "Італія", "schuller": "Іспанія", "nowodvorski": "Польща",
           "tk lighting": "Польща", "azzardo": "Польща", "zuma line": "Польща", "mantra": "Іспанія", "faro": "Іспанія"}
COLORS = ["антрацит", "білий", "чорний", "хром", "золото", "латунь", "мідь", "сірий", "прозорий", "бронза", "нікель",
          "бежевий", "коричневий", "зелений", "синій", "рожевий", "кава", "срібло"]
e = html.escape


def opt(cat, code, value):
    a = REF[cat].get(code)
    if not a or value is None:
        return None
    v = a["opts"].get(str(value))
    return (code, a["name"], v, str(value)) if v else None


def raw(cat, code, value):
    a = REF[cat].get(code)
    if not a or value in (None, "", 0):
        return None
    return (code, a["name"], None, f"{value:g}" if isinstance(value, float) else str(value))


def num(s):
    m = re.search(r"\d+(?:[.,]\d+)?", s or "")
    return float(m.group().replace(",", ".")) if m else None


def cpath(C, i):
    p = []
    while i in C and len(p) < 8:
        p.append(C[i][1]); i = C[i][0]
    return "/".join(reversed(p))


def clean_html(s):
    s = re.sub(r"<(/?)(strong)>", r"<\1b>", s or "")
    s = re.sub(r"<(?!/?(?:p|br|b|ul|li)\b)[^>]*>", "", s)
    return re.sub(r"<(p|b|ul|li)\s[^>]*>", r"<\1>", s).strip()[:12000]


def dims(o, p):
    """Розміри в см. У Ideal Lux у фіді вони в мм (Mapa ap1 d15 → «Діаметр 150»)."""
    k = 0.1 if "ideal lux" in (o.findtext("vendor") or "").lower() else 1
    return {n: (round(num(p.get(n)) * k, 1) if num(p.get(n)) else None) for n in ("Висота", "Ширина", "Глибина", "Діаметр")}


def pick(cat, code, *vals):
    """Перше значення, яке є в довіднику (без різниці регістру)."""
    a = REF[cat].get(code)
    if not a:
        return None
    low = {k.lower(): k for k in a["opts"]}
    for v in vals:
        if v and v.lower() in low:
            return opt(cat, code, low[v.lower()])
    return None


UPH = {"тканина": "тканина", "екошкіра": "екошкіра", "велюр": "велюр", "шкіра": "штучна шкіра", "рогожка": "рогожка"}


def furn_params(cat, o, p, name, path):
    low = name.lower()
    out = []
    vendor = (o.findtext("vendor") or "").strip().lower().replace("-", " ")
    out.append(opt(cat, "brand", BRAND.get(vendor)))
    col = (p.get("Колір") or "").lower()
    grp = (p.get("Група кольорів") or "").lower()
    leg = (p.get("Матеріал ніжок") or "").lower()
    uph = UPH.get((p.get("Матеріал оббивки") or "").lower())
    top = (p.get("Матеріал столешниці") or "").lower()
    k = 0.1 if "ideal lux" in vendor else 1
    H, W, Dp, L, Dia = (num(p.get(n)) for n in ("Висота", "Ширина", "Глибина", "Довжина", "Діаметр"))
    mm = lambda v: int(round(v * 10)) if v else None
    if cat in ("387", "4244", "4245", "5336", "7195", "4264"):
        for code, v in (("4814", H), ("6455", W), ("5932", Dp), ("2471", L or (W if cat in ("4244", "4245") else None)), ("3968", Dia)):
            if v:
                out.append(raw(cat, code, mm(v)))
    if cat == "387":
        out.append(pick(cat, "10308", "металеві" if "метал" in leg else "дерев'яні" if "дерев" in leg else None))
        out.append(pick(cat, "10343", "метал" if "метал" in leg else None))
        out.append(pick(cat, "12992", leg))
        out.append(pick(cat, "10350", uph))
        out.append(pick(cat, "12097", grp))
        out.append(pick(cat, "11997", col, grp))
        out.append(pick(cat, "10347", "для кухні"))
    elif cat == "4244":
        out.append(pick(cat, "10307", "складні (розкладні)" if (p.get("Розкладний") or "").startswith("Так") else "обідній"))
        form = (p.get("Форма стільниці") or "").lower() or ("кругла" if "Круглі" in path else "овальна" if "Овальні" in path else "прямокутна" if "Прямокутні" in path else "")
        out.append(pick(cat, "2222", form))
        out.append(pick(cat, "11996", top))
        out.append(pick(cat, "10343", "метал" if "метал" in leg or "metal" in (p.get("Матеріал конструкції") or "") else None))
        out.append(pick(cat, "12022", col, grp))
        out.append(pick(cat, "10347", "для кухні"))
    elif cat == "4245":
        out.append(pick(cat, "10307", "журнальний столик"))
        out.append(pick(cat, "2419", "прямокутна" if "Прямокутні" in path else "кругла" if "Круглі" in path else None))
        out.append(pick(cat, "11996", top))
        out.append(pick(cat, "10347", "журнальний"))
    elif cat in ("5336", "7195"):
        if cat == "5336":
            out.append(pick(cat, "10306", "класичне крісло"))
        out.append(pick(cat, "10350", uph))
        out.append(pick(cat, "11997", col, grp))
        out.append(pick(cat, "10343", "метал" if "метал" in leg else None))
        out.append(pick(cat, "10347", "для дому"))
    elif cat == "9738":
        out.append(pick(cat, "17347", "прямий"))
        out.append(pick(cat, "17348", "вітальня"))
        out.append(raw(cat, "14513", mm(H)))
        out.append(raw(cat, "14514", mm(W)))
        out.append(raw(cat, "10527", Dp))
        out.append(pick(cat, "17364", col))
    elif cat == "2329":
        m = re.search(r"(\d{2,3})\s*[×x/]\s*(\d{2,3})", name + " " + (p.get("Розмір") or ""))
        if m:
            out.append(raw(cat, "111", float(m.group(1))))
            out.append(raw(cat, "2470", float(m.group(2))))
        out.append(pick(cat, "7169", "прямокутна"))
        out.append(pick(cat, "7232", grp, col))
        out.append(pick(cat, "7172", (p.get("Матеріал") or "").split("|")[0].lower()))
        out.append(pick(cat, "7275", "універсальний"))
    elif cat == "1778":
        out.append(pick(cat, "51", "годинник"))
        out.append(pick(cat, "12320", "кварцові" if "кварц" in (p.get("Механізм") or "").lower() else None))
        out.append(pick(cat, "78", col))
        out.append(pick(cat, "13071", "для вітальні"))
        if Dia:
            out.append(raw(cat, "2195", Dia))
    if cat == "4264":
        out.append(pick(cat, "78", col))
    kg = num(p.get("Вага"))
    if kg and "762" in REF[cat]:
        out.append(raw(cat, "762", kg))
    vc = o.findtext("vendor_code")
    if vc:
        out.append(raw(cat, "producer_code", vc.strip()))
    out.append(opt(cat, "14195", "14 днів з дня покупки"))
    out.append(opt(cat, "measure", "шт."))
    return [x for x in out if x]


def params(cat, o, p, name):
    low = name.lower()
    out = []
    vid = {"5627": "підвіс" if "підвісн" in low else "люстра", "5628": "бра", "5621": "торшер", "5620": "настільна лампа",
           "5912": "бра" if "бра" in low else "світильник точковий", "5891": "світильник точковий"}[cat]
    out.append(opt(cat, "51", vid))
    if cat == "5627":
        out.append(opt(cat, "12798", "підвісна" if "підвісн" in low else "пристельова"))
    if cat == "5891":
        out.append(opt(cat, "6232", "вбудовуваний" if "врізн" in low or "вбудов" in low else "накладний"))
    vendor = (o.findtext("vendor") or "").strip().lower().replace("-", " ")
    out.append(opt(cat, "brand", BRAND.get(vendor)))
    out.append(opt(cat, "country_of_origin", COUNTRY.get(vendor)))
    col = (p.get("Колір") or "").lower() or next((c for c in COLORS if c in low), "")
    out.append(opt(cat, "78", {"кава": "коричневий", "срібло": "сріблястий"}.get(col, col)))
    src = p.get("Джерело світла") or ""
    m = re.search(r"([A-Z]{1,3}\d+(?:\.\d)?)\s*max\s*(\d+)\s*x\s*(\d+)", src)
    if m:
        out.append(opt(cat, "6397", m.group(1)))
        out.append(raw(cat, "586", float(m.group(2))))
        out.append(raw(cat, "587", float(m.group(3))))
        out.append(opt(cat, "6286", "лампа розжарювання (змінна)" if cat == "5627" else "світлодіодна (LED)"))
    elif "LED" in src.upper() or "led" in low:
        w = num(src)
        if w:
            out.append(raw(cat, "587", w))
        out.append(opt(cat, "6286", "вбудований LED-модуль (незмінний)" if cat == "5627" else "вбудований світлодіод (LED)"))
    lamps = p.get("Лампи у комплекті")
    if lamps:
        out.append(opt(cat, "6028", "з лампою" if lamps.lower().startswith("так") else "без лампи"))
    ip = num(p.get("Рівень захисту"))
    if ip:
        out.append(raw(cat, "5728", ip))
    k = num(p.get("Кольорова температура"))
    if k:
        out.append(raw(cat, "6449", int(k)))
        out.append(opt(cat, "6532", str(int(k))))
        out.append(opt(cat, "6447", "теплий" if k <= 3300 else "нейтральний" if k < 5000 else "холодний"))
    lm = num(p.get("Світловий потік"))
    if lm:
        out.append(raw(cat, "6213", lm))
    D = dims(o, p)
    for nm, code in (("Висота", "110"), ("Ширина", "111"), ("Глибина", "112"), ("Діаметр", "2195")):
        v = D[nm]
        if v:
            out.append(raw(cat, code, v))
    kg = num(p.get("Вага"))
    if kg:
        out.append(raw(cat, "762" if "762" in REF[cat] else "3588", kg))
    vc = o.findtext("vendor_code")
    if vc:
        out.append(raw(cat, "producer_code", vc.strip()))
    if vendor in ("eglo", "ideal lux"):   # гарантія 12 міс. (Ігор, 26.12.2026)
        out.append(raw(cat, "113", 12.0))
    out.append(raw(cat, "5609", 220.0))
    out.append(opt(cat, "14195", "14 днів з дня покупки"))
    out.append(opt(cat, "measure", "шт."))
    return [x for x in out if x]


# ---- обов'язкові поля Епіцентру, яких немає в даних сайту: колір, стиль, призначення, матеріал, вид/форма люстри ----
CKW = [("чорн", "чорний"), ("black", "чорний"), ("біл", "білий"), ("white", "білий"), ("сір", "сірий"), ("grey", "сірий"),
          ("gray", "сірий"), ("графіт", "графіт"), ("золот", "золотий"), ("gold", "золотий"), ("латун", "латунь"), ("brass", "латунь"),
          ("хром", "хром"), ("chrome", "хром"), ("нікел", "нікель"), ("нікель", "нікель"), ("мідь", "мідь"), ("мідн", "мідь"),
          ("copper", "мідь"), ("бронз", "бронзовий"), ("срібл", "сріблястий"), ("silver", "сріблястий"), ("беж", "бежевий"),
          ("кремов", "кремовий"), ("коричн", "коричневий"), ("шоколад", "коричневий"), ("горіх", "коричневий"), ("зелен", "зелений"),
          ("оливк", "зелений"), ("синій", "синій"), ("син", "синій"), ("блакит", "блакитний"), ("рожев", "рожевий"), ("пудр", "рожевий"),
          ("червон", "червоний"), ("бордо", "бордовий"), ("жовт", "жовтий"), ("гірчич", "жовтий"), ("помаранч", "помаранчевий"),
          ("прозор", "прозорий"), ("натурал", "натуральний"), ("дуб", "коричневий")]
ALT = {"бронзовий": ["бронзовий", "бронза"], "латунь": ["латунь", "золотий"], "мідь": ["мідь", "бронзовий"], "графіт": ["графіт", "темно-сірий", "сірий"],
       "кремовий": ["кремовий", "бежевий"], "натуральний": ["натуральний", "коричневий"], "нікель": ["нікель", "сріблястий", "хром"],
       "хром": ["хром", "сріблястий"], "сріблястий": ["сріблястий", "срібний", "хром"], "бордовий": ["бордовий", "червоний"]}
PURPOSE = {"5627": ["для вітальні", "для спальні", "для кухні"], "5912": ["для вітальні", "для спальні", "для кухні"],
           "5628": ["для спальні", "для вітальні", "для коридора"], "5891": ["для вітальні", "для кухні", "для коридора"],
           "5620": ["для вітальні", "для спальні", "для кабінету"], "387": ["для кухні", "для їдальні", "для вітальні"],
           "4244": ["для кухні", "для їдальні", "для вітальні"], "5336": ["для вітальні", "для спальні"],
           "4245": ["журнальний", "для вітальні"], "4264": ["для передпокою", "для вітальні", "для спальні"],
           "7195": ["для дому", "для спальні"], "2329": ["у залу", "в спальню"], "1778": ["універсальні"]}
STYLE_KW = [("кришт", "кришталь"), ("crystal", "кришталь"), ("лофт", "лофт"), ("loft", "лофт"), ("vintage", "ретро"), ("ретро", "ретро"),
            ("retro", "ретро"), ("класич", "класичний"), ("classic", "класичний"), ("скандин", "скандинавський")]


def base_color(*texts):
    for t in texts:
        t = (t or "").lower()
        for k, v in CKW:
            if k in t:
                return v
    return None


IMG_COL = json.load(open("epicentr/img_colors.json", encoding="utf-8")) if os.path.exists("epicentr/img_colors.json") else {}


def extra_params(cat, o, p, name, have):
    a = REF[cat]
    out = []
    low = name.lower()
    col_src = p.get("Колір") or p.get("Група кольорів") or ""
    bc = base_color(col_src, name) or IMG_COL.get(o.get("id") or "")   # колір із фото — коли у фіді немає
    src = p.get("Джерело світла") or ""
    mw = re.search(r"(\d+)\s*[xх×]\s*(\d+(?:[.,]\d+)?)", p.get("MAX потужність ламп/діодів, Вт") or "", re.I) or \
        re.search(r"(\d+)\s*[xх×]\s*(\d+(?:[.,]\d+)?)", src, re.I) or \
        re.search(r"/\s*(\d+)\s+(\d+(?:[.,]\d+)?)\s*W\b", o.findtext("description") or "", re.I)   # EGLO: «стельовий/3 60W E27»
    dsock = re.search(r"/\s*\d+\s+\d+(?:[.,]\d+)?\s*W\s+([A-Z]{1,3}\d*(?:\.\d)?|LED)\b", o.findtext("description") or "", re.I)
    if dsock:
        src = src + " " + dsock.group(1)
    if "586" in a and "586" not in have:
        out.append(raw(cat, "586", float(mw.group(1)) if mw else 1.0))
    if mw and "587" in a and "587" not in have:
        out.append(raw(cat, "587", float(mw.group(2).replace(",", "."))))
    for code, x in a.items():
        if code in have or not x.get("opts"):
            continue
        n = x["name"]
        r = None
        if n.startswith("Колір") and n not in ("Колір світіння",) and bc:
            r = pick(cat, code, col_src.strip(), *ALT.get(bc, [bc]))
        elif n.startswith("Призначення") and cat in PURPOSE:
            r = pick(cat, code, *PURPOSE[cat])  # одне значення: повтор paramcode Епіцентр може не прийняти
        elif n == "Стиль":
            kw = next((v for k, v in STYLE_KW if k in low), None)
            r = pick(cat, code, kw, "сучасний", "модерн", "мінімалізм", "скандинавський")
        elif n in ("Матеріал основи", "Матеріал корпусу") and cat not in FURN:
            m = next((v for k, v in (("дерев", "дерево"), ("бамбук", "дерево"), ("мармур", "мармур"), ("кераміч", "кераміка"), ("бетон", "бетон")) if k in low), None)
            r = pick(cat, code, m, "метал")
        elif n == "Вид люстри":
            src = (p.get("Джерело світла") or "").upper()
            r = pick(cat, code, "кришталева" if "кришт" in low else "абажурна" if "абажур" in low else "LED-люстра (світлодіодна)" if "LED" in src else "плафонна")
        elif n == "Форма люстри":
            f = next((v for k, v in (("кільц", "кільце"), ("ring", "кільце"), ("circle", "кільце"), ("лінійн", "лінійна"), ("linear", "лінійна"),
                                     ("каскад", "каскадна"), ("павук", "павук"), ("молекул", "молекула"), ("куля", "куля"), ("sfera", "куля"),
                                     ("globe", "куля"), ("конус", "конусна"), ("квадрат", "квадратна"), ("square", "квадратна")) if k in low), None)
            r = pick(cat, code, f, "кругла")
        elif n == "Тип лампи":
            sock = re.search(r"\b(E27|E14|GU10|GU5\.3|G9|G4|GX53|R7S|E40|MR16)\b", src + " " + name, re.I)
            r = pick(cat, code, "лампа розжарювання (змінна)", "лампа розжарювання", "світлодіодна (LED)") if sock else \
                pick(cat, code, "вбудований LED-модуль (незмінний)", "вбудований світлодіод (LED)", "світлодіодна (LED)")
        elif n == "Вид вимикача":
            r = pick(cat, code, *(("на дроті", "кнопка", "на корпусі") if cat in ("5620", "5621") else ("без вимикача", "кнопка", "на корпусі")))
        elif n == "Матеріал плафонів і підвісок":
            t = low + " " + (o.findtext("description") or "").lower()[:1500]
            m = next((v for k, v in (("кришт", "кришталь"), ("crystal", "кришталь"), ("абажур", "текстиль"), ("тканин", "текстиль"),
                                     ("текстил", "текстиль"), ("ротанг", "ротанг"), ("бамбук", "бамбук"), ("керамі", "кераміка"),
                                     ("дерев", "дерево"), ("папер", "папір"), ("скл", "скло"), ("glass", "скло"), ("акрил", "акрил"),
                                     ("пластик", "пластик")) if k in t), None)
            r = pick(cat, code, m, "метал")
        elif n == "Кількість ламп освітлення" and x["type"] == "select":
            k = int(mw.group(1)) if mw else 1
            r = pick(cat, code, "10 і більше" if k >= 10 else str(k))
        if r:
            out.append(r)
    return [x for x in out if x]


def package(o, p):
    """Габарити з упаковкою (обов'язкові): розмір товару + 5 см, вага + 0,5 кг; без даних — 30×30×30 см, 2 кг."""
    if "Килим" in (o.findtext("name_ua") or ""):   # килим їде скрученим рулоном
        return [("width", "Ширина упаковки", 300), ("length", "Глибина упаковки", 300), ("height", "Висота упаковки", 2100),
                ("weight", "Вага упаковки", 15000)]
    D = dims(o, p)
    h, w, d, dia = (D[k] for k in ("Висота", "Ширина", "Глибина", "Діаметр"))
    w = w or dia or 25
    d = d or dia or 25
    h = min(h or 25, 120)
    nm = (o.findtext("name_ua") or "").lower()
    guess = next((v for k, v in (("стіл", 30), ("консоль", 25), ("крісло", 12), ("банкетка", 10), ("стілець", 7), ("дзеркало", 8),
                                 ("годинник", 1.5)) if k in nm), 1.5)   # оцінка, коли ваги у фіді немає
    kg = (num(p.get("Вага")) or guess) + 0.5
    return [("width", "Ширина упаковки", int((w + 5) * 10)), ("length", "Глибина упаковки", int((d + 5) * 10)),
            ("height", "Висота упаковки", int((h + 5) * 10)), ("weight", "Вага упаковки", int(kg * 1000))]


try:
    EGLO_SPECS = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "epicentr", "eglo_specs.json"), encoding="utf-8"))
except Exception:
    EGLO_SPECS = {}


def build(src, dst):
    root = ET.parse(src).getroot()
    C = {c.get("id"): (c.get("parentId"), (c.text or "").strip()) for c in root.iter("category")}
    out, st = [], {"deco_offers": 0, "deco_skipped": 0}
    for o in root.iter("offer"):
        oid = o.get("id") or ""
        if not oid.startswith("D"):
            continue
        path = cpath(C, o.findtext("categoryId"))
        cat = next((c for k, c in ROZ if path.startswith(k)), None)
        if not cat or "вуличн" in (o.findtext("name_ua") or "").lower():
            st["deco_skipped"] += 1
            continue
        p = {x.get("name"): (x.text or "").strip() for x in o.findall("param")}
        name = (o.findtext("name_ua") or o.findtext("name") or "").strip()
        if (o.findtext("vendor") or "").strip().lower() == "eglo":   # характеристики, які надіслав EGLO (28.12.2026)
            art = next((a for a in re.findall(r"\b(\d{5,6})\b", name + " " + (o.findtext("vendor_code") or "")) if a in EGLO_SPECS), None)
            for k, v in EGLO_SPECS.get(art, {}).items():
                if not p.get(k):
                    p[k] = v
        pics = [x.text.strip().replace("/storage/market/small/", "/storage/market/big/") for x in o.findall("picture") if x.text]
        avail = o.get("available") == "true"
        out.append(f'<offer id="{e(oid)}" available="{"true" if avail else "false"}">')
        out.append(f"<price>{e(o.findtext('price') or '')}</price>")
        po = o.findtext("price_old")
        if po and num(po) and num(po) > (num(o.findtext("price")) or 0):
            out.append(f"<price_old>{e(po)}</price_old>")
        out.append(f"<availability>{'in_stock' if avail else 'out_of_stock'}</availability>")
        out.append(f'<category code="{cat}">{e(NAMES[cat])}</category>')
        if pics:
            out.append(f"<picture>{e(', '.join(pics[:10]))}</picture>")
        out.append(f'<name lang="ua">{e(name[:150])}</name>')
        out.append(f'<description lang="ua"><![CDATA[{clean_html(o.findtext("description_ua") or o.findtext("description") or "")}]]></description>')
        out.append(f'<attribute_set code="{cat}">{e(NAMES[cat])}</attribute_set>')
        pl = furn_params(cat, o, p, name, path) if cat in FURN else params(cat, o, p, name)
        pl += extra_params(cat, o, p, name, {x[0] for x in pl})
        for code, pname, vcode, val in pl:
            if vcode:
                out.append(f'<param paramcode="{code}" name="{e(pname)}" valuecode="{e(vcode)}">{e(val)}</param>')
            else:
                out.append(f'<param paramcode="{code}" name="{e(pname)}"><![CDATA[{val}]]></param>')
        out.append('<param paramcode="ratio" name="Мінімальна кратність товару"><![CDATA[1]]></param>')
        for code, pname, val in package(o, p):
            out.append(f'<param paramcode="{code}" name="{pname}"><![CDATA[{val}]]></param>')
        out.append("</offer>")
        st["deco_offers"] += 1
    # товари, що зникли з фіду (продані / зняті), лишаємо «немає в наявності», щоб Епіцентр їх не продавав
    seen_f = os.path.join(HERE, "epicentr", "deco_seen.json")
    try:
        seen = json.load(open(seen_f, encoding="utf-8"))
    except Exception:
        seen = {}
    now = {}
    for l in out:
        if l.startswith('<offer id="'):
            cur = l.split('"')[1]
        elif l.startswith("<price>"):
            now[cur] = [l[7:-8]]
        elif l.startswith("<category code="):
            now[cur].append(l.split('"')[1])
        elif l.startswith('<name lang="ua">'):
            now[cur].append(html.unescape(l[16:-7]))
    for oid, v in seen.items():
        if oid not in now and len(v) == 3:
            out.append(f'<offer id="{e(oid)}" available="false"><price>{e(v[0])}</price><availability>out_of_stock</availability>'
                       f'<category code="{v[1]}">{e(NAMES.get(v[1], ""))}</category><name lang="ua">{e(v[2])}</name></offer>')
            now[oid] = v
            st["deco_out_of_stock"] = st.get("deco_out_of_stock", 0) + 1
    json.dump(now, open(seen_f, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    s = open(dst, encoding="utf-8").read()
    s = re.sub(r'<offer id="D\d+".*?</offer>\n?', "", s, flags=re.S)   # повторний запуск — без дублів
    s = s.replace("</offers>", "\n".join(out) + "\n</offers>", 1)
    open(dst, "w", encoding="utf-8").write(s)
    return st


if __name__ == "__main__":
    print(build(sys.argv[1], sys.argv[2]))
