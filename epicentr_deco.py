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
NAMES = {"5627": "Люстри", "5628": "Бра", "5621": "Торшери", "5620": "Настільні лампи",
         "5912": "Стельові світильники", "5891": "Точкові світильники"}
# шлях категорії у фіді Rozetka → категорія Епіцентру; вуличне, трекове, підсвічування — поки ні
ROZ = [("Світло/Люстри", "5627"), ("Світло/Бра/Підсвіч", None), ("Світло/Бра/Декоративне підсвіч", None),
       ("Світло/Бра", "5628"), ("Світло/Торшери", "5621"), ("Світло/Настільні лампи", "5620"),
       ("Світло/Світильник стельовий", "5912"), ("Світло/Точечні ліхтарики", "5891")]
BRAND = {"eglo": "Eglo", "ideal lux": "Ideal Lux", "tk lighting": "TK Lighting", "azzardo": "AZzardo",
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
    vendor = (o.findtext("vendor") or "").strip().lower()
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


def package(o, p):
    """Габарити з упаковкою (обов'язкові): розмір товару + 5 см, вага + 0,5 кг; без даних — 30×30×30 см, 2 кг."""
    D = dims(o, p)
    h, w, d, dia = (D[k] for k in ("Висота", "Ширина", "Глибина", "Діаметр"))
    w = w or dia or 25
    d = d or dia or 25
    h = min(h or 25, 120)
    kg = (num(p.get("Вага")) or 1.5) + 0.5
    return [("width", "Ширина упаковки", int((w + 5) * 10)), ("length", "Глибина упаковки", int((d + 5) * 10)),
            ("height", "Висота упаковки", int((h + 5) * 10)), ("weight", "Вага упаковки", int(kg * 1000))]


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
        for code, pname, vcode, val in params(cat, o, p, name):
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
