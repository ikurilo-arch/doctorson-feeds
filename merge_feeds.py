"""Додає товари DoctorDeco до фіду doctorson (один магазин на Rozetka і Prom).

Щоб номери не збігалися з doctorson:
- id товарів DoctorDeco отримують префікс «D» (D4015);
- id категорій DoctorDeco зсуваються на +100000 (112 → 100112), parentId так само.
Запуск: python3 merge_feeds.py base.xml deco.xml out.xml
"""
import sys
import xml.etree.ElementTree as ET

PREFIX = "D"
CAT_SHIFT = 100000


def shift(cat_id):
    return str(int(cat_id) + CAT_SHIFT) if cat_id and cat_id.isdigit() else cat_id


def merge(base_path, deco_path, out_path):
    base = ET.parse(base_path)
    shop = base.getroot().find("shop")
    cats = shop.find("categories")
    offers = shop.find("offers")
    deco_shop = ET.parse(deco_path).getroot().find("shop")

    for c in deco_shop.find("categories"):
        c = ET.fromstring(ET.tostring(c))
        c.set("id", shift(c.get("id")))
        if c.get("parentId"):
            c.set("parentId", shift(c.get("parentId")))
        cats.append(c)

    added = 0
    for o in deco_shop.find("offers"):
        o = ET.fromstring(ET.tostring(o))
        o.set("id", PREFIX + o.get("id"))
        cat = o.find("categoryId")
        if cat is not None:
            cat.text = shift(cat.text)
        offers.append(o)
        added += 1

    ET.indent(base)
    body = ET.tostring(base.getroot(), encoding="unicode")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n' + body)
    return sum(1 for _ in offers), added


if __name__ == "__main__":
    print(merge(*sys.argv[1:4]))
