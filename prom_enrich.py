"""Prom: доповнюємо фід характеристиками й описами з уже очищеного фіду Rozetka (той самий id товару).

Prom тримає товари поза каталогом, коли в них немає характеристик (761 з 1319 були без жодної).
Наявні параметри Prom не чіпаємо, додаємо лише ті назви, яких бракує; порожній опис беремо з Rozetka.
Запуск: python3 prom_enrich.py docs/prom_uk.xml docs/rozetka_uk.xml docs/prom_uk.xml
"""
import sys
import xml.etree.ElementTree as ET

SKIP = {"Тип товару", "Розмір матраца"}  # службовий Rozetka; «Розмір матраца» Prom вимагає числом — є Ширина/Довжина


def main(prom, roz, out):
    tree = ET.parse(prom)
    r = {o.get("id"): o for o in ET.parse(roz).getroot().iter("offer")}
    added = descr = touched = nopic = 0
    # без фото Prom не бере товар у каталог (Silence Vellure, 25.12.2026) — не передаємо
    for parent in tree.getroot().iter("offers"):
        for o in list(parent):
            if not [p for p in o.findall("picture") if (p.text or "").strip()]:
                parent.remove(o)
                nopic += 1
    for o in tree.getroot().iter("offer"):
        src = r.get(o.get("id"))
        if src is None:
            continue
        have = {p.get("name") for p in o.findall("param")}
        n0 = added
        for p in src.findall("param"):
            if p.get("name") in have or p.get("name") in SKIP or not (p.text or "").strip():
                continue
            o.append(p)
            have.add(p.get("name"))
            added += 1
        d = o.find("description")
        if not (d is not None and (d.text or "").strip()) and (src.findtext("description") or "").strip():
            if d is None:
                d = ET.SubElement(o, "description")
            d.text = src.findtext("description")
            descr += 1
        touched += added > n0
    ET.indent(tree)
    with open(out, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(tree.getroot(), encoding="unicode"))
    print({"no_photo_skipped": nopic, "offers_enriched": touched, "params_added": added, "descr_added": descr})


if __name__ == "__main__":
    main(*sys.argv[1:4])
