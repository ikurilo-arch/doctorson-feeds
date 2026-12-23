"""Невеликі залишки для показу «Залишилось лише N шт.» на сторінках товарів (np-widget.js).

Беремо stock_quantity з фідів самих сайтів (вони оновлюються після імпорту залишків),
усі товари з залишком > 0 (Karibian/Celesti з 5 шт. = «5+»). Результат: docs/np/stock.json = {"s": {id: N}, "d": {id: N}, "t": час}.
Запуск: python3 make_stock.py son_rozetka.xml deco_rozetka.xml docs/np/stock.json
"""
import json
import os
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

MAX_SHOW = 3  # 1–3 шт. — червона плашка «Залишилось лише N шт.», більше — зелена «на складі N шт.»
CAPPED = ("karibian", "celesti", "сelesti")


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
        if q > 0 and o.get("available") != "false":
            vendor = (o.findtext("vendor") or "").lower()
            # Karibian обрізає залишок до 5, у Celesti завжди 5 — пишемо «5+»
            capped = q >= 5 and any(v in vendor for v in CAPPED)
            out[o.get("id")] = "5+" if capped else q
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
