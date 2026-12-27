"""Список матраців FDM для «подарунок за покупку на сайті» (np-widget.js читає docs/np/gift_fdm.json).
Запуск: python3 make_gift.py docs/rozetka_uk.xml docs/np/gift_fdm.json"""
import json, os, re, sys
import xml.etree.ElementTree as ET

src, dst = sys.argv[1], sys.argv[2]
ids, imgs = [], set()
for o in ET.parse(src).getroot().iter("offer"):
    oid = o.get("id", "")
    if oid.startswith("D") or (o.findtext("vendor") or "").strip() != "FDM":
        continue
    n = o.findtext("name_ua") or o.findtext("name") or ""
    if not re.search("атрац", n) or re.search("аматрац|опер|одушк", n):
        continue
    ids.append(oid)
    pic = o.find("picture")
    if pic is not None and pic.text:
        imgs.add(os.path.basename(pic.text))
json.dump({"ids": ids, "imgs": sorted(imgs)}, open(dst, "w"), ensure_ascii=False)
print("gift_fdm:", len(ids))
