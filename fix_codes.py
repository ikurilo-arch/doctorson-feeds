"""
Артикул (vendor_code) у фідах Doctor Son: у CMS у полі «Артикул» багатьох матраців стоїть розмір
(«160 x 200»), а в частини товарів він порожній. Для Rozetka/Prom/ShopEx артикул має бути унікальним,
тож такі значення замінюємо на «DS-<id пропозиції>». Нормальні унікальні артикули не чіпаємо.
"""
import collections
import re
import xml.etree.ElementTree as ET

SIZE = re.compile(r"^\s*\d+([.,]\d+)?\s*[xхX×*]\s*\d+")


def fix_vendor_codes(root):
    offers = list(root.iter("offer"))
    tag = lambda o: o.find("vendor_code") if o.find("vendor_code") is not None else o.find("vendorCode")
    cnt = collections.Counter(((tag(o).text if tag(o) is not None else "") or "").strip() for o in offers)
    fixed = 0
    for o in offers:
        t = tag(o)
        v = ((t.text if t is not None else "") or "").strip()
        if v and not SIZE.match(v) and cnt[v] == 1:
            continue
        if t is None:
            t = ET.SubElement(o, "vendor_code")
        t.text = "DS-" + o.get("id")
        fixed += 1
    return fixed
