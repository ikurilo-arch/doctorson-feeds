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


def in_stock(o):
    try:
        q = float(o.findtext("stock_quantity") or 0)
    except ValueError:
        q = 0
    return o.get("available") == "true" and q > 0


def fmt(x):
    return str(int(round(x)))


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
    pics = [p.text.replace("/storage/market/small/", "/storage/market/big/")
            for p in o.findall("picture") if p.text]
    return {
        "id": oid,
        "url": (o.findtext("url") or "").replace("doctordeco.com.ua/", "doctordeco.com.ua/uk/", 1)
        if "/uk/" not in (o.findtext("url") or "") else o.findtext("url"),
        "price": sale or base,
        "old": base if sale else None,
        "stock": int(float(o.findtext("stock_quantity"))),
        "cat": o.findtext("categoryId"),
        "pics": pics,
        "name": (o.findtext("name") or "").strip(),
        "vendor": (o.findtext("vendor") or "").strip().replace("Сelesti", "Celesti"),
        "code": (o.findtext("vendor_code") or "").strip(),
        "desc": o.findtext("description") or "",
        "params": [(p.get("name"), p.text) for p in o.findall("param") if p.text],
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

    # ---- Prom (YML Prom: oldprice, quantity_in_stock, vendorCode) ----
    root, shop = shop_header("yml_catalog", src_shop, date)
    offers = ET.SubElement(shop, "offers")
    for d in items:
        o = ET.SubElement(offers, "offer", id=d["id"], available="true")
        ET.SubElement(o, "url").text = d["url"]
        ET.SubElement(o, "price").text = fmt(d["price"])
        if d["old"]:
            ET.SubElement(o, "oldprice").text = fmt(d["old"])
        ET.SubElement(o, "currencyId").text = "UAH"
        ET.SubElement(o, "categoryId").text = d["cat"]
        for p in d["pics"]:
            ET.SubElement(o, "picture").text = p
        ET.SubElement(o, "name").text = d["name"]
        ET.SubElement(o, "name_ua").text = d["name"]
        ET.SubElement(o, "vendor").text = d["vendor"]
        ET.SubElement(o, "vendorCode").text = d["code"] or d["id"]
        ET.SubElement(o, "quantity_in_stock").text = str(d["stock"])
        ET.SubElement(o, "description").text = d["desc"]
        for n, v in d["params"]:
            ET.SubElement(o, "param", name=n).text = v
    write_xml(root, out_prom)

    with_sale = sum(1 for d in items if d["old"])
    return len(items), with_sale, sum(1 for d in items if d["id"] not in prices)


if __name__ == "__main__":
    print(build(*sys.argv[1:5]))
