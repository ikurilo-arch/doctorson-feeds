"""
Власний фід Rozetka: бере фід MiruMir (rozetka_uk.xml) і виправляє ціни.
У фіді MiruMir <price> для товарів у євро — число в євро без перерахунку, акційної ціни немає.
Правильні гривневі ціни беремо з фіду Prom того ж сайту (там <price> = ціна продажу з урахуванням акції,
<oldprice>/<price_old> = основна).
Товари не в наявності з фіду прибираємо (рішення 2026-12-18: на Rozetka лише наявне).
Запуск: python3 build_rozetka.py rozetka_uk.xml prom_uk.xml out.xml
"""
import sys
import xml.etree.ElementTree as ET



def write_xml(tree, path):
    """Як у фідах сайту: декларація з подвійними лапками (деякі майданчики не приймають одинарні)."""
    body = ET.tostring(tree.getroot(), encoding="unicode")
    with open(path, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n' + body)

def prom_prices(path):
    out = {}
    for o in ET.parse(path).getroot().iter("offer"):
        price = o.findtext("price")
        old = o.findtext("oldprice") or o.findtext("price_old")
        if price:
            out[o.get("id")] = (float(price), float(old) if old else None)
    return out


def fmt(x):
    return str(int(round(x)))


def build(roz_path, prom_path, out_path):
    prices = prom_prices(prom_path)
    tree = ET.parse(roz_path)
    root = tree.getroot()
    curs = root.find("shop").find("currencies")  # лишаємо лише гривню
    if curs is not None:
        for c in list(curs):
            curs.remove(c)
        ET.SubElement(curs, "currency", id="UAH", rate="1")
    fixed = missing = 0
    offers = root.find("shop").find("offers")
    for o in list(offers):
        oid = o.get("id")
        # правило Ігоря (А): на Rozetka лише те, що є в наявності — інше не вивантажуємо
        if o.get("available") != "true" or not float(o.findtext("stock_quantity") or 0) > 0:
            offers.remove(o)
            continue
        p = o.find("price")
        old = o.find("price_old")
        if oid in prices:
            sale, base = prices[oid]
            p.text = fmt(sale)
            if base and base > sale:
                if old is None:
                    old = ET.SubElement(o, "price_old")
                old.text = fmt(base)
            elif old is not None:
                o.remove(old)
            fixed += 1
        else:
            # немає в Prom: беремо гривневу price_old як ціну продажу
            if old is not None and old.text:
                p.text = fmt(float(old.text))
                o.remove(old)
            missing += 1
        c = o.find("currencyId")
        if c is not None:
            c.text = "UAH"
        if float(p.text or 0) < 200:   # дешевше 200 ₴ — лише на сайті (Ігор, 29.12.2026)
            offers.remove(o)
    from fix_codes import fix_vendor_codes
    fix_vendor_codes(root)
    ET.indent(tree)
    write_xml(tree, out_path)
    return fixed, missing


if __name__ == "__main__":
    print(build(*sys.argv[1:4]))
