"""Monomarket для кабінету DoctorDeco: власний каталог (XML) і ціни/залишки (JSON).

Сайт віддає Monomarket лише товари з позначкою «Monomarket» у картці (Ideal Lux, EGLO туди не потрапляють).
Тут:
- каталог = каталог сайту (/monomarket_feed_uk.xml) + усі інші товари в наявності з фіду Rozetka сайту
  у тому самому форматі; плюс дописані характеристики, яких вимагає Monomarket (EXTRA_TAGS);
- ціни = фід Google сайту (гривні, акційна ціна), залишки = фід Rozetka сайту; продаємо лише наявне.
Запуск: python3 build_deco_mono.py mono_feed.xml deco_rozetka.xml google_feed.xml mono_offers.json out_catalog.xml out_offers.json
"""
import os
import json
from holidays import dispatch_days
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

from build_deco import eglo_pic, is_bulb, google_prices, in_stock, too_cheap, uah

WAREHOUSE = "7322706"

# характеристики, яких Monomarket вимагає, а на сайті їх немає (code → {назва: значення})
EXTRA_TAGS = {
    "9609": {"Кількість дверцят": "0", "Кількість полиць": "0", "Кількість ящиків": "2",
             "Тип монтажу": "Підвісна"},  # Actona Avignon — підвісна тумба з 2 ящиками
}


def write_xml(root, path):
    ET.indent(root)
    with open(path, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(root, encoding="unicode"))


def add_tags(offer, code):
    extra = EXTRA_TAGS.get(code)
    if not extra:
        return
    tags = offer.find("tags")
    if tags is None:
        tags = ET.SubElement(offer, "tags")
    have = {p.get("name") for p in tags.findall("param")}
    for name, value in extra.items():
        if name not in have:
            ET.SubElement(tags, "param", name=name).text = value


def new_offer(o, cats):
    """Товар із фіду Rozetka сайту → формат каталогу Monomarket, як його робить сайт."""
    code = o.get("id")
    brand = (o.findtext("vendor") or "").strip().replace("Сelesti", "Celesti")
    name = (o.findtext("name") or "").strip()
    x = ET.Element("offer")
    for tag, val in (("id", code), ("code", code), ("vendor_code", f"{brand} {name}".strip()),
                     ("title", f"{brand} {name} Doctordeco".strip()),
                     ("category", cats.get(o.findtext("categoryId"), "")),
                     ("category_id", o.findtext("categoryId") or ""),
                     ("brand", brand), ("availability", "Є в наявності"),
                     ("description", o.findtext("description") or "")):
        ET.SubElement(x, tag).text = val
    imgs = ET.SubElement(x, "image_link")
    pics = [p.text.replace("/storage/market/small/", "/storage/market/big/") for p in o.findall("picture") if p.text]
    for u in pics or eglo_pic(o):
        ET.SubElement(imgs, "picture").text = u
    tags = ET.SubElement(x, "tags")
    for p in o.findall("param"):
        if p.text:
            ET.SubElement(tags, "param", name=p.get("name")).text = p.text
    return x


def fill_dims(offers_el):
    """Дублікати карток (той самий товар/колір) без розмірів: беремо розміри з картки-«близнюка»."""
    donors = {}
    for o in offers_el.findall("offer"):
        if o.findtext("height") and o.findtext("width"):
            donors.setdefault(o.findtext("vendor_code"), o)
    for o in offers_el.findall("offer"):
        if o.findtext("height") and o.findtext("width"):
            continue
        d = donors.get(o.findtext("vendor_code"))
        if d is None:
            continue
        for tag in ("height", "width", "length"):
            if d.findtext(tag) and o.find(tag) is None:
                el = ET.Element(tag); el.text = d.findtext(tag)
                o.insert(list(o).index(o.find("availability")) + 1, el)
        tags = o.find("tags")
        if tags is None:
            tags = ET.SubElement(o, "tags")
        have = {p.get("name") for p in tags.findall("param")}
        for p in d.find("tags").findall("param"):
            if p.get("name") not in have:
                ET.SubElement(tags, "param", name=p.get("name")).text = p.text


def excluded():
    """Коди з deco_mono_exclude.txt (напр. фото < 800 px — Monomarket їх не приймає)."""
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "deco_mono_exclude.txt")
    if not os.path.exists(p):
        return set()
    return {l.split("#")[0].strip() for l in open(p, encoding="utf-8") if l.split("#")[0].strip()}


# Monomarket 29.12: «Не вказано: форма / матеріал ніжок / матеріал стільниці / матеріал сидіння» —
# беремо з категорії й опису картки (лише те, що прямо написано в описі)
SHAPES = {"круглі": "Круглий", "овальні": "Овальний", "прямокутні": "Прямокутний", "квадратні": "Квадратний"}
MATERIALS = [("кераміч", "Кераміка"), ("керамік", "Кераміка"), ("скл", "Скло"), ("мармур", "Мармур"),
             ("шпон", "Шпон"), ("мдф", "МДФ"), ("дсп", "ДСП"), ("масив", "Дерево"), ("дерев", "Дерево"),
             ("сталь", "Метал"), ("сталі", "Метал"), ("метал", "Метал"), ("хром", "Метал"),
             ("екошкір", "Екошкіра"), ("шкір", "Шкіра"), ("велюр", "Велюр"), ("оксамит", "Велюр"),
             ("букле", "Букле"), ("тканин", "Тканина"), ("пластик", "Пластик")]

TOP = {"Скло", "Кераміка", "Мармур", "Шпон", "МДФ", "ДСП", "Дерево", "Метал"}
LEGS = {"Метал", "Дерево", "МДФ", "Пластик", "Мармур"}
SEAT = {"Тканина", "Екошкіра", "Шкіра", "Велюр", "Букле", "Пластик", "Дерево"}


# Характеристики, яких немає в описі, підтверджені Ігорем (код картки → параметри)
MANUAL_PARAMS = {
    "18179": {"Матеріал стільниці": "МДФ фарбований"},  # Nicolas AMSTERDAM, Ігор 31.12.2026
}


def furniture_tags(o):
    import re as _re, html as _html
    title = (o.findtext("title") or "").lower()
    cat = (o.findtext("category") or "").strip().lower()
    desc = _re.sub(r"<[^>]+>", " ", _html.unescape(o.findtext("description") or ""))
    sents = _re.split(r"(?<=[.!?])\s+", desc)
    tags = o.find("tags")
    if tags is None:
        tags = ET.SubElement(o, "tags")
    have = {p.get("name") for p in tags.findall("param")}

    def put(name, value):
        if value and name not in have:
            ET.SubElement(tags, "param", name=name).text = value
            have.add(name)

    for name, value in MANUAL_PARAMS.get(o.findtext("code") or "", {}).items():
        put(name, value)

    def about(allowed, *keys):
        """Матеріал, згаданий найближче до слова-ключа: після нього (до 80 знаків) або прямо перед ним
        («металеві ніжки», «сталі ніжка»). Лише значення, можливі для цієї характеристики."""
        best = None
        for x in sents:
            t = x.lower()
            for k in keys:
                i = t.find(k)
                while i >= 0:
                    for mk, mv in MATERIALS:
                        if mv not in allowed:
                            continue
                        for j in (t.find(mk, i), t.rfind(mk, max(0, i - 25), i)):
                            if j < 0:
                                continue
                            d = j - i if j >= i else (i - j) + 5
                            if d <= 80 and (best is None or d < best[0]):
                                best = (d, mv)
                    i = t.find(k, i + 1)
        return best[1] if best else None

    if _re.search(r"\bстіл\b|\bстолик", title):
        put("Форма", SHAPES.get(cat))
        put("Матеріал стільниці", about(TOP, "стільниц"))
        put("Матеріал ніжок", about(LEGS, "ніжк", "опор", "платформ", "основ", "каркас"))
    if _re.search(r"крісл|стілець|стільц|табурет|пуф|банкетк", title):
        put("Матеріал сидіння", about(SEAT, "оббив", "сидін", "обтягн"))
        put("Матеріал ніжок", about(LEGS, "ніжк", "каркас", "опор"))


def build(mono_path, roz_path, google_path, offers_json, out_catalog, out_offers):
    skip = excluded()
    prices = google_prices(google_path)
    roz = ET.parse(roz_path).getroot().find("shop")
    cats = {c.get("id"): c.text for c in roz.find("categories")}
    stock = {}
    for o in roz.find("offers"):
        stock[o.get("id")] = (int(float(o.findtext("stock_quantity") or 0)) if in_stock(o) else 0, o)
        b, s_ = prices.get(o.get("id"), (None, None))
        if too_cheap(o, s_ or b or uah(o.findtext("price_old"))):
            skip.add(o.get("id"))

    cat_root = ET.parse(mono_path).getroot()
    offers_el = cat_root.find("offers")
    codes = []
    for o in offers_el.findall("offer"):
        code = o.findtext("code")
        src = stock.get(code, (0, None))[1]
        if code in skip:
            offers_el.remove(o)
            continue
        if src is not None and is_bulb(src):  # лампи й комплектуючі — тільки на сайті (Igor, 25.12)
            offers_el.remove(o)
            continue
        imgs = o.find("image_link")
        if src is not None and (imgs is None or not list(imgs)):
            if imgs is None:
                imgs = ET.SubElement(o, "image_link")
            for u in eglo_pic(src):
                ET.SubElement(imgs, "picture").text = u
        if imgs is None or not list(imgs):   # без фото Monomarket товар не приймає («Немає фото»)
            offers_el.remove(o)
            continue
        codes.append(code)
        add_tags(o, code)
        furniture_tags(o)
    added = 0
    for code, (q, o) in stock.items():
        if q > 0 and code not in codes and code not in skip:
            x = new_offer(o, cats)
            if x.find("image_link") is None or not list(x.find("image_link")):
                continue
            add_tags(x, code)
            furniture_tags(x)
            offers_el.append(x)
            codes.append(code)
            added += 1
    fill_dims(offers_el)
    cat_root.set("date", datetime.now().strftime("%Y-%m-%d %H:%M"))
    write_xml(cat_root, out_catalog)

    tmpl = json.load(open(offers_json, encoding="utf-8"))["data"][0]
    data, avail_n = [], 0
    for code in codes:
        q, o = stock.get(code, (0, None))
        base, sale = prices.get(code, (None, None))
        if base is None and o is not None:
            base = uah(o.findtext("price_old"))
        price = round(sale or base or 0)
        avail = q > 0 and price > 0
        avail_n += avail
        data.append({
            "code": code,
            "price": price,
            "old_price": round(base) if (avail and sale) else None,
            "availability": avail,
            "stock": q if avail else 0,
            "warehouses": [{"id": WAREHOUSE, "stock": q if avail else 0}],
            "warranty_type": tmpl.get("warranty_type", "no"),
            "warranty_period": 12 if o is not None and (o.findtext("vendor") or "").strip().lower() in ("eglo", "ideal lux") else 0,
            "max_pay_in_parts": tmpl.get("max_pay_in_parts", 3),
            "days_to_dispatch": dispatch_days(o.findtext("vendor") if o is not None else "", tmpl.get("days_to_dispatch", 3)),  # holidays.py
            "delivery_methods": tmpl.get("delivery_methods", []),
        })
    doc = {"total": len(data), "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "data": data}
    with open(out_offers, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
    return len(codes), added, avail_n


if __name__ == "__main__":
    print(build(*sys.argv[1:7]))
