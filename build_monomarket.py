"""Ціни й залишки для Monomarket (JSON offers) з живого фіду Prom сайту.

Каталог Monomarket — статичний XML на сайті і/або живий фід /monomarket_feed_uk.xml; коди беремо з обох.
Продаємо тільки те, що є в наявності: усе інше — availability=false, stock=0.
"""
import json
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from holidays import dispatch_days

WAREHOUSE = "7322706"
# гарантія виробника, місяців (Ігор 23.12.2026); Monomarket: поле warranty_period, місяці (підтримка 27.12.2026)
WARRANTY = {"emm": 12, "fdm": 24, "silence": 24, "karibian": 36, "lordflex": 120, "brn": 24, "jbm": 24, "armona": 12}


def warranty(vendor):
    v = (vendor or "").lower()
    return next((m for k, m in WARRANTY.items() if k in v), 0)
DELIVERY = [{"method": m, "price": 0} for m in
            ("nova-post:branch", "nova-post:cargo_branch", "nova-post:postomat", "courier:nova-post")]


def catalog_codes(paths):
    """Коди з одного або кількох каталогів (через кому), без повторів, у порядку появи."""
    seen = []
    for path in paths.split(","):
        for o in ET.parse(path).getroot().iter("offer"):
            c = o.findtext("id")
            if c and c not in seen:
                seen.append(c)
    return seen


def site_offers(path):
    out = {}
    for o in ET.parse(path).getroot().iter("offer"):
        price = o.findtext("price")
        if not price:
            continue
        old = o.findtext("price_old") or o.findtext("oldprice")
        stock = int(float(o.findtext("stock_quantity") or 0))
        if o.get("available") != "true":
            stock = 0
        out[o.get("id")] = (round(float(price)), round(float(old)) if old else None, stock, o.findtext("vendor"))
    return out


def build(catalog_path, prom_path, base_json, out_path):
    site = site_offers(prom_path)
    # запасна ціна для товарів, яких уже немає у фіді сайту (Monomarket не любить ціну 0)
    base = {x["code"]: x["price"] for x in json.load(open(base_json, encoding="utf-8"))["data"]}
    data, instock = [], 0
    for code in catalog_codes(catalog_path):
        price, old, stock, vendor = site.get(code, (None, None, 0, None))
        if price is None:
            price = base.get(code) or 0
        if old is not None and old <= price:
            old = None
        avail = stock > 0 and price > 0
        instock += avail
        data.append({
            "code": code,
            "price": price,
            "old_price": old if avail else None,
            "availability": avail,
            "stock": stock if avail else 0,
            "warehouses": [{"id": WAREHOUSE, "stock": stock if avail else 0}],
            "warranty_type": "no",
            "warranty_period": warranty(vendor),
            "max_pay_in_parts": 8,
            "days_to_dispatch": dispatch_days(vendor, 3),  # святкові вихідні складу FDM/Silence/EGLO (holidays.py)
            "delivery_methods": DELIVERY,
        })
    doc = {"total": len(data),
           "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "data": data}
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
    return len(data), instock


if __name__ == "__main__":
    print(build(*sys.argv[1:5]))
