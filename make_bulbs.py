"""Лампочки DoctorDeco в наявності — для блоку «Лампи до цього світильника» на сторінці товару.
На маркетплейси лампочки не йдуть (build_deco.is_bulb), тому беремо їх із фіду сайту.
Запуск: python3 make_bulbs.py src/deco_rozetka.xml src/deco_google.xml docs/np/bulbs.json
Рядок: [цоколь, назва, ціна грн, акційна або 0, залишок, url, фото]
"""
import json
import re
import sys
import xml.etree.ElementTree as ET

from build_deco import BULB_RE, BULB_ANY, ITEM_RE, fix_url, google_prices

SOCK = re.compile(r"(?i)\b(E27|E14|GU10|GU5[.,]3|G9|G4|GX53|E40|R7S|G13|GY6[.,]35)\b")


def norm(s):
    return (s or "").replace("Е", "E").replace("е", "e")


roz, goo, out = sys.argv[1:4]
prices = google_prices(goo)
imgs = {}
for item in ITEM_RE.findall(open(goo, encoding="utf-8").read()):
    i = re.search(r"<g:id>(.*?)</g:id>", item)
    im = re.search(r"<g:image_link>(.*?)</g:image_link>", item)
    if i and im:
        imgs[i.group(1).strip()] = im.group(1).strip()
rows = []
for o in ET.parse(roz).getroot().iter("offer"):
    name = o.findtext("name") or ""
    if not (BULB_RE.search(name) or BULB_ANY.search(name)):
        continue
    try:
        q = int(float(o.findtext("stock_quantity") or 0))
    except ValueError:
        q = 0
    if o.get("available") != "true" or q <= 0:
        continue
    m = SOCK.search(norm(name))
    if not m:
        continue
    oid = o.get("id")
    base, sale = prices.get(oid, (None, None))
    if not base:
        continue
    sock = m.group(1).upper().replace(",", ".")
    url = fix_url(o.findtext("url") or "")
    img = imgs.get(oid, "")
    if not re.search(r"\.(jpe?g|png|webp)$", img, re.I):
        vc = (o.findtext("vendor_code") or "").strip().lower()
        # обкладинки EGLO завантажені масово за артикулом: /storage/market/small/eglo-12545.jpg
        img = "https://doctordeco.com.ua/storage/market/small/" + (vc + ".jpg" if vc else url.rstrip("/").split("/")[-1] + "-doctordeco-com-ua-cover.jpg")
    rows.append([sock, name.strip(), round(base), round(sale or 0), q, url, img])
rows.sort(key=lambda r: (r[0], r[3] or r[2]))
json.dump({"items": rows}, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("bulbs:", len(rows), sorted({r[0] for r in rows}))
