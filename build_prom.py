"""Власний фід Prom: фід сайту prom_uk.xml, але лише товари в наявності.

Товари «під замовлення» / без залишку з фіду прибираємо — так не потрібні галочки «Вигрузка Prom» на сайті.
У кабінеті Prom для товарів, яких немає у файлі, має стояти «Немає в наявності» (або «Приховати»).
Запуск: python3 build_prom.py prom_uk.xml out.xml
"""
import sys
import xml.etree.ElementTree as ET



def write_xml(tree, path):
    """Як у фідах сайту: декларація з подвійними лапками (деякі майданчики не приймають одинарні)."""
    body = ET.tostring(tree.getroot(), encoding="unicode")
    with open(path, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n' + body)

def in_stock(o):
    try:
        q = float(o.findtext("stock_quantity") or 0)
    except ValueError:
        q = 0
    return o.get("available") == "true" and q > 0 and float(o.findtext("price") or 0) > 0


def build(src, out):
    tree = ET.parse(src)
    kept = dropped = 0
    for offers in tree.getroot().iter("offers"):
        for o in list(offers):
            if o.tag != "offer":
                continue
            if in_stock(o) and float(o.findtext("price") or 0) >= 200:   # дешевше 200 ₴ — лише на сайті
                kept += 1
            else:
                offers.remove(o)
                dropped += 1
    from fix_codes import fix_vendor_codes
    fix_vendor_codes(tree.getroot())
    write_xml(tree, out)
    return kept, dropped


if __name__ == "__main__":
    print(build(*sys.argv[1:3]))
