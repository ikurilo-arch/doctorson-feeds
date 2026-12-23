"""Невеликі залишки для показу «Залишилось лише N шт.» на сторінках товарів (np-widget.js).

Беремо stock_quantity з фідів самих сайтів (вони оновлюються після імпорту залишків),
лишаємо тільки товари з 1–3 шт (у Celesti завжди 5 — їх не показуємо). Результат: docs/np/stock.json = {"s": {id: N}, "d": {id: N}, "t": час}.
Запуск: python3 make_stock.py son_rozetka.xml deco_rozetka.xml docs/np/stock.json
"""
import json
import os
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

MAX_SHOW = 3


def small(path):
    out = {}
    if not path or not os.path.exists(path) or not os.path.getsize(path):
        return None
    for _, o in ET.iterparse(path):
        if o.tag != "offer":
            continue
        try:
            q = int(float(o.findtext("stock_quantity") or 0))
        except ValueError:
            q = 0
        if 0 < q <= MAX_SHOW and o.get("available") != "false":
            out[o.get("id")] = q
        o.clear()
    return out


def main(son, deco, dst):
    old = json.load(open(dst)) if os.path.exists(dst) else {}
    s, d = small(son), small(deco)
    data = {"s": s if s is not None else old.get("s", {}),
            "d": d if d is not None else old.get("d", {}),  # DoctorDeco не відповів — лишаємо минулі
            "t": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ")}
    with open(dst, "w") as f:
        json.dump(data, f, separators=(",", ":"), sort_keys=True)
    print("doctorson:", len(data["s"]), "DoctorDeco:", len(data["d"]))


if __name__ == "__main__":
    main(*sys.argv[1:4])
