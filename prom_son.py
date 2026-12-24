"""Фід Prom лише з товарами doctorson (без DoctorDeco, id «D…»), уже з характеристиками й описами.
Запуск: python3 prom_son.py docs/prom_uk.xml docs/prom_son_uk.xml
"""
import sys
import xml.etree.ElementTree as ET

tree = ET.parse(sys.argv[1])
n = 0
for offers in tree.getroot().iter("offers"):
    for o in list(offers):
        if o.tag == "offer" and (o.get("id") or "").startswith("D"):
            offers.remove(o)
        elif o.tag == "offer":
            n += 1
            for prm in o.findall("param"):
                if prm.get("name") == "Розмір матраца":  # Prom: «повинна бути числом» — є Ширина/Довжина
                    o.remove(prm)
            v = o.find("vendor")
            if v is not None and (v.text or "").strip() == "EMM Ukraine":  # Prom: «Невідомий виробник»
                v.text = "EMM"
with open(sys.argv[2], "w", encoding="utf-8") as f:
    f.write('<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(tree.getroot(), encoding="unicode"))
print("prom_son:", n)
