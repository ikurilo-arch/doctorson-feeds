"""Фіди DoctorDeco (doctordeco.com.ua) для Rozetka і Prom: лише товари в наявності, ціни в гривнях.

Звідки дані (сайт MiruMir оновлює свої фіди раз на добу, близько 13:00):
- /export/rozetka_uk.xml — усі товари: назва, фото, опис, характеристики, залишок.
  Але <price> там — число у валюті товару (USD/EUR) без перерахунку, а акційної ціни немає.
- /google_feed_uk.xml — правильні ціни в гривнях: <g:price> = основна, <g:sale_price> = акційна.

Фото беремо у великому розмірі (/storage/market/big/ замість /small/).
Запуск: python3 build_deco.py rozetka_uk.xml google_feed_uk.xml docs/deco/rozetka_uk.xml docs/deco/prom_uk.xml
"""
import re
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timezone, timedelta

ITEM_RE = re.compile(r"<item>(.*?)</item>", re.S)


def write_xml(root, path):
    ET.indent(root)
    body = ET.tostring(root, encoding="unicode")
    with open(path, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n' + body)


def fix_url(u):
    """Посилання з двома сегментами (/uk/108/alma, /uk/629a0819f0c6a/up-ap2) сайт відкриває як 404,
    а та сама сторінка працює за /uk/<alias>. Залишаємо лише останній сегмент."""
    u = (u or "").strip()
    m = re.match(r"(https?://[^/]+)/(?:uk/|ru/)?(.+)$", u)
    if not m:
        return u
    return f"{m.group(1)}/uk/{m.group(2).rstrip('/').rsplit('/', 1)[-1]}"


def uah(text):
    """«34 304 UAH» → 34304.0"""
    if not text:
        return None
    digits = re.sub(r"[^\d.,]", "", text).replace(",", ".")
    try:
        return float(digits)
    except ValueError:
        return None


def google_prices(path):
    """id → (основна ціна, акційна або None), обидві в гривнях."""
    text = open(path, encoding="utf-8").read()
    out = {}
    for item in ITEM_RE.findall(text):
        def g(tag):
            m = re.search(rf"<g:{tag}>(.*?)</g:{tag}>", item, re.S)
            return m.group(1).strip() if m else None
        oid = g("id")
        base = uah(g("price"))
        sale = uah(g("sale_price"))
        if oid and base:
            if sale is not None and not 0 < sale < base:
                sale = None
            out[oid] = (base, sale)
    return out


# Ігор 23.12.2026: лампочки (E14, E27, G9…) продаємо лише на сайті, на маркетплейси не виставляємо
BULB_RE = re.compile(r"(?i)^\s*(світлодіодна лампа|лампа\s+(напівпровідник|галоген|розжар|світлодіод|енергозбер|led|e\d|е\d|g\d|gu\d|r7s))|лампочк|lampadina")


# Ігор 25.12.2026: комплектуючі (компоненти/конектори трекових систем, аксесуари для світильників, пульти, датчики)
# теж лише на сайті — на маркетплейсах вони без основного світильника не продаються і псують вітрину
PARTS_RE = re.compile(r"(?i)компонент\s+трекової|аксесуар\s+для\s+світильник|комплектуюч|конектор|коннектор|з.єднувач|заглушк|колектор|блок\s+живлення|трансформатор|драйвер\s+для|пульт|connector|\bkit\b")
BULB_ANY = re.compile(r"(?i)світлодіодна\s+лампа|лампа\s+світлодіодна|^\s*\(нов\.арт.*\)\s*лампа")


def is_bulb(o):
    n = o.findtext("name") or ""
    return bool(BULB_RE.search(n) or BULB_ANY.search(n) or PARTS_RE.search(n))


def eglo_pic(o):
    """EGLO-обкладинки залиті масово за артикулом (/storage/market/big/eglo-12345.jpg), а фід сайту їх не показує."""
    vc = (o.findtext("vendor_code") or "").strip()
    if re.fullmatch(r"(?i)EGLO-\d+", vc):
        return ["https://doctordeco.com.ua/storage/market/big/" + vc.lower() + ".jpg"]
    return []


def in_stock(o):
    if is_bulb(o):
        return False
    try:
        q = float(o.findtext("stock_quantity") or 0)
    except ValueError:
        q = 0
    return o.get("available") == "true" and q > 0


def fmt(x):
    return str(int(round(x)))


MIN_MARKET_PRICE = 600   # дешевше 600 ₴ — лише на сайті (Ігор, 30.12.2026: доставка ~140 ₴ + комісія 21% — нижче ~515 ₴ збиток; було 200)


def too_cheap(o, price):
    """Дешеві товари цих брендів не йдуть на маркетплейси: після комісії й доставки нічого не лишається."""
    # Подарункові сертифікати продаються лише на сайті (Ігор, 28.12.2026)
    if "сертифікат" in (o.findtext("name") or "").lower() or "сертификат" in (o.findtext("name") or "").lower():
        return True
    # Бренди лише для сайту, не на маркетплейси (Samoa — Ігор, 30.12.2026)
    if site_only(o):
        return True
    return bool(price and price < MIN_MARKET_PRICE)


SITE_ONLY = ("samoa",)


def site_only(o):
    t = " ".join([o.findtext("vendor") or "", o.findtext("name") or "", o.findtext("vendor_code") or "", o.findtext("vendorCode") or ""]).lower()
    return any(b in t for b in SITE_ONLY)


DIM_PARAMS = ("Діаметр", "Висота", "Довжина", "Ширина", "Глибина")
DIM_RE = re.compile(r"\s*(?:Ø\s*\d+(?:[.,]\d+)?(?:\s*мм)?|висота\s+\d+(?:[.,]\d+)?\s*мм|\d+(?:[.,]\d+)?\s*[×x]\s*\d+(?:[.,]\d+)?\s*мм)", re.I)


def clean_dims(name, params):
    """Rozetka відхиляє товар, якщо розмір у назві не збігається з характеристиками
    (назва в мм з каталогу постачальника, параметри сайту в см). Тоді прибираємо розмір з назви."""
    found = [float(x.replace(",", ".")) for x in re.findall(r"(\d+(?:[.,]\d+)?)", " ".join(m.group(0) for m in DIM_RE.finditer(name)))]
    if not found:
        return name
    dims = []
    for n, v in params:
        if n in DIM_PARAMS:
            try:
                dims.append(float(str(v).replace(",", ".")) * 10)
            except ValueError:
                pass
    if dims and all(any(abs(f - d) <= 0.5 for d in dims) for f in found):
        return name
    P = {n: str(v).replace(".", ",") for n, v in params if n in DIM_PARAMS}
    if "Діаметр" in P:
        tail = "Ø" + P["Діаметр"] + (" висота " + P["Висота"] if "Висота" in P else "") + " см"
    elif "Довжина" in P and "Висота" in P:
        tail = P["Довжина"] + "×" + P["Висота"] + " см"
    elif "Висота" in P:
        tail = "висота " + P["Висота"] + " см"
    else:
        tail = ""
    m = DIM_RE.search(name)
    out = name[:m.start()] + (" " + tail if tail else "") + DIM_RE.sub("", name[m.start():])
    return re.sub(r"\s{2,}", " ", out).strip()


def offer_data(o, prices):
    """Спільні поля одного товару або None, якщо продавати не можна."""
    if not in_stock(o):
        return None
    oid = o.get("id")
    if oid in prices:
        base, sale = prices[oid]
    else:
        # запасний варіант: price_old у фіді Rozetka — це основна ціна в гривнях
        base, sale = uah(o.findtext("price_old")), None
    if not base:
        return None
    if too_cheap(o, sale or base):
        return None
    pics = [p.text.replace("/storage/market/small/", "/storage/market/big/")
            for p in o.findall("picture") if p.text] or eglo_pic(o)
    params = [(p.get("name"), p.text) for p in o.findall("param") if p.text]
    name0 = (o.findtext("name") or "").strip()
    name = name0.replace("Крісло-банкет ", "Крісло-банкетка ")
    desc = (o.findtext("description") or "").replace(name0, name)
    return {
        "id": oid,
        "url": fix_url(o.findtext("url")),
        "price": sale or base,
        "old": base if sale else None,
        "stock": int(float(o.findtext("stock_quantity"))),
        "cat": o.findtext("categoryId"),
        "pics": pics,
        "name": name,
        "vendor": (o.findtext("vendor") or "").strip().replace("Сelesti", "Celesti"),
        "code": (o.findtext("vendor_code") or "").strip(),
        "desc": desc,
        "params": params,
    }


def shop_header(root_tag, src_shop, date):
    root = ET.Element(root_tag, date=date)
    shop = ET.SubElement(root, "shop")
    ET.SubElement(shop, "name").text = "DoctorDeco"
    ET.SubElement(shop, "company").text = "DoctorDeco"
    ET.SubElement(shop, "url").text = "https://doctordeco.com.ua"
    curs = ET.SubElement(shop, "currencies")
    ET.SubElement(curs, "currency", id="UAH", rate="1")
    cats = ET.SubElement(shop, "categories")
    for c in src_shop.find("categories"):
        cats.append(c)
    return root, shop


def build(roz_path, google_path, out_rozetka, out_prom):
    prices = google_prices(google_path)
    src = ET.parse(roz_path).getroot()
    src_shop = src.find("shop")
    items = [d for d in (offer_data(o, prices) for o in src_shop.find("offers")) if d]
    date = datetime.now(timezone(timedelta(hours=2))).strftime("%Y-%m-%d %H:%M")

    # ---- Rozetka (формат як у фіді сайту) ----
    root, shop = shop_header("yml_catalog", src_shop, date)
    offers = ET.SubElement(shop, "offers")
    for d in items:
        o = ET.SubElement(offers, "offer", id=d["id"], available="true")
        ET.SubElement(o, "url").text = d["url"]
        ET.SubElement(o, "price").text = fmt(d["price"])
        if d["old"]:
            ET.SubElement(o, "price_old").text = fmt(d["old"])
        ET.SubElement(o, "stock_quantity").text = str(d["stock"])
        ET.SubElement(o, "currencyId").text = "UAH"
        ET.SubElement(o, "categoryId").text = d["cat"]
        for p in d["pics"]:
            ET.SubElement(o, "picture").text = p
        ET.SubElement(o, "name").text = d["name"]
        ET.SubElement(o, "vendor").text = d["vendor"]
        ET.SubElement(o, "vendor_code").text = d["code"] or d["id"]
        ET.SubElement(o, "description").text = d["desc"]
        for n, v in d["params"]:
            ET.SubElement(o, "param", name=n).text = v
    write_xml(root, out_rozetka)
    root = ET.parse(out_rozetka).getroot()

    # ---- Prom: той самий формат, що й фід Prom doctorson (price_old, stock_quantity) ----
    write_xml(root, out_prom)


    with_sale = sum(1 for d in items if d["old"])
    return len(items), with_sale, sum(1 for d in items if d["id"] not in prices)


if __name__ == "__main__":
    print(build(*sys.argv[1:5]))
