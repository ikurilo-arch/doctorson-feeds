"""Компактний індекс товарів DoctorDeco для чат-консультанта (пошук за словами у Worker).
Запуск: python3 make_deco_index.py docs/deco/rozetka_uk.xml docs/np/deco_index.json
Рядок: [назва, бренд, категорія, ціна, залишок, url, «ключові характеристики»]
"""
import json
import sys
import xml.etree.ElementTree as ET

root = ET.parse(sys.argv[1]).getroot()
cats = {c.get("id"): (c.get("parentId"), (c.text or "").strip()) for c in root.iter("category")}


def path(cid):
    out, seen = [], set()
    while cid in cats and cid not in seen:
        seen.add(cid)
        pid, name = cats[cid]
        out.append(name)
        cid = pid
    return " / ".join(reversed(out[:3]))


KEEP = ("Колір", "Матеріал", "Ширина", "Висота", "Глибина", "Діаметр", "Довжина", "Цоколь", "Потужність", "Стиль", "Тип")
rows = []
for o in root.iter("offer"):
    try:
        price = round(float(o.findtext("price") or 0))
    except ValueError:
        continue
    if not price:
        continue
    ps = [f"{p.get('name')}: {(p.text or '').strip()[:40]}" for p in o.findall("param")
          if (p.text or "").strip() and any(p.get("name", "").startswith(k) for k in KEEP)][:6]
    qty = o.findtext("stock_quantity") or "0"
    rows.append([(o.findtext("name") or "").strip(), (o.findtext("vendor") or "").strip(), path(o.findtext("categoryId")),
                 price, int(float(qty)) if qty.replace(".", "").isdigit() else 0, (o.findtext("url") or "").strip(), "; ".join(ps)])
with open(sys.argv[2], "w", encoding="utf-8") as f:
    json.dump({"n": len(rows), "items": rows}, f, ensure_ascii=False, separators=(",", ":"))
print("deco_index:", len(rows))
