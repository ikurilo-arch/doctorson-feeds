"""Власний товарний каталог Monomarket із живого фіду сайту (monomarket_feed_uk.xml) з виправленнями.

Що виправляємо:
- габарити: у товарів, створених імпортом, сайт рахує їх у метрах (200 → 20000 см, або 2 → «2 x 2»);
  розмір беремо з назви товару у фіді Prom («… 160×200 см»), висоту нормалізуємо;
- назву/vendor_code: «… см 2 x 2 Doctorson» → «… 160 x 200 см Doctorson»;
- параметр «Розміри товару в упаковці» перераховуємо в см.
Запуск: python3 build_mono_catalog.py monomarket_feed_uk.xml prom_uk.xml out.xml
"""
import re
from mattress_load import load_for, PARAM
import sys
import xml.etree.ElementTree as ET

SIZE_RE = re.compile(r"(\d{2,3})\s*[×xх]\s*(\d{2,3})")



def write_xml(tree, path):
    """Як у фідах сайту: декларація з подвійними лапками (деякі майданчики не приймають одинарні)."""
    body = ET.tostring(tree.getroot(), encoding="unicode")
    with open(path, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n' + body)

def prom_sizes(path):
    out = {}
    for o in ET.parse(path).getroot().iter("offer"):
        m = SIZE_RE.search(o.findtext("name") or "")
        if m:
            out[o.get("id")] = (int(m.group(1)), int(m.group(2)))
    return out


def cm(v):
    """Значення габариту → см (сайт міг віддати в метрах або помножити на 100)."""
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    if x >= 1000:
        x /= 100
    elif 0 < x < 3:
        x *= 100
    return round(x, 1)


def set_text(o, tag, value):
    el = o.find(tag)
    if value is None:
        return
    if el is None:
        el = ET.SubElement(o, tag)
    el.text = f"{value:.1f}"


def fix_title(text, w, l):
    """Прибираємо зіпсований хвіст («см», «2 x 2», «см 120 x 200») і ставимо «W x L см» перед Doctorson."""
    if not text or not w:
        return text
    t = text.strip()
    brand_tail = t.endswith("Doctorson")
    if brand_tail:
        t = t[: -len("Doctorson")].rstrip()
    prev = None
    while prev != t:
        prev = t
        t = re.sub(r"(\s+см|\s+[\d.,]+\s*[xх×]\s*[\d.,]+)$", "", t).rstrip()
    t = f"{t} {w} x {l} см" + (" Doctorson" if brand_tail else "")
    return " ".join(t.split())


def build(live_path, prom_path, out_path):
    sizes = prom_sizes(prom_path)
    tree = ET.parse(live_path)
    fixed = 0
    for o in tree.getroot().iter("offer"):
        code = o.findtext("code")
        w, l = sizes.get(code, (None, None))
        h = cm(o.findtext("height"))
        if w is None:
            w, l = cm(o.findtext("width")), cm(o.findtext("length"))
            w = int(w) if w else None
            l = int(l) if l else None
        before = ET.tostring(o)
        set_text(o, "height", h)
        if w:
            set_text(o, "width", w)
            set_text(o, "length", l)
        for tag in ("title", "vendor_code"):
            el = o.find(tag)
            if el is not None and w and l:
                el.text = fix_title(el.text, w, l)
        for p in o.iter("param"):
            if p.get("name") == "Розміри товару в упаковці" and w and l:
                p.text = f"{l} x {w} x {int(h) if h else 0} cm"
        # Monomarket вимагає спальний розмір і навантаження для матраців
        tags = o.find("tags")
        names = {p.get("name") for p in o.iter("param")}
        is_matt = "матрац" in (o.findtext("category") or "").lower()
        if tags is not None and is_matt:
            if "Розмір матраца" not in names and w and l:
                ET.SubElement(tags, "param", name="Розмір матраца").text = f"{w} x {l}"
            kg = load_for(o.findtext("title"))
            if kg and PARAM not in names:
                ET.SubElement(tags, "param", name=PARAM).text = str(kg)
        fixed += before != ET.tostring(o)
    write_xml(tree, out_path)
    return sum(1 for _ in tree.getroot().iter("offer")), fixed


if __name__ == "__main__":
    print(build(*sys.argv[1:4]))
