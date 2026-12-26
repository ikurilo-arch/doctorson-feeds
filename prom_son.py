"""Фід Prom кабінету «Doctor Son» (4248713): товари doctorson + DoctorDeco (id «D…», з 26.12 — за рішенням Ігоря), з характеристиками й описами.
Запуск: python3 prom_son.py docs/prom_uk.xml docs/prom_son_uk.xml
"""
import re
import sys
import xml.etree.ElementTree as ET
from google_deco_feed import GC, UA

tree = ET.parse(sys.argv[1])
CATS = {c.get("id"): (c.get("parentId"), (c.text or "").strip()) for c in tree.getroot().iter("category")}


def cat_path(cid):
    p = []
    while cid in CATS and len(p) < 8:
        p.append(CATS[cid][1]); cid = CATS[cid][0]
    return " / ".join(reversed(p))


def deco_title(o):
    """«Torre pt1 small Чорний» → «Світильник Ideal Lux Torre pt1 small Чорний»: покупець на Prom шукає за типом товару."""
    nm = (o.findtext("name") or "").strip()
    if not nm or re.match(r"[А-Яа-яІіЇїЄєҐґ]", nm):
        return None
    gc = next(v for k, v in GC if not k or re.search(k, cat_path(o.findtext("categoryId") or "")))
    t = next((u for k, u in UA if k in gc), "")
    b = (o.findtext("vendor") or "").strip()
    return (t + " " + (b + " " if b and b.lower() not in nm.lower() else "") + nm).strip()[:140]


n = 0
for offers in tree.getroot().iter("offers"):
    for o in list(offers):
        if o.tag == "offer":
            n += 1
            if (o.get("id") or "").startswith("D"):
                t = deco_title(o)
                if t:
                    o.find("name").text = t
            # Prom: «Відсутня назва українською» — назви й описи в нас українські, дублюємо в *_ua
            for src, dst in (("name", "name_ua"), ("description", "description_ua")):
                e = o.find(src)
                if e is not None and o.find(dst) is None:
                    ua = ET.Element(dst); ua.text = e.text
                    o.insert(list(o).index(e) + 1, ua)
            for prm in o.findall("param"):
                if prm.get("name") == "Розмір матраца":  # Prom: «повинна бути числом» — є Ширина/Довжина
                    o.remove(prm)
            v = o.find("vendor")
            if v is not None and (v.text or "").strip() == "EMM Ukraine":  # Prom: «Невідомий виробник»
                v.text = "EMM"
with open(sys.argv[2], "w", encoding="utf-8") as f:
    f.write('<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(tree.getroot(), encoding="unicode"))
print("prom_son:", n)
