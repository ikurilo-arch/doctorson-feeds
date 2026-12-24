"""Живий каталог для квізу «Smart Match» (doctorsonsmartmatchv4.html на сайті).

База характеристик моделей — docs/np/quiz_base.json (з квізу v3: тип, жорсткість, висота, навантаження…).
Кожні 3 год оновлюємо ціну з фіду сайту (prom_uk.xml) і наявність з docs/np/stock.json:
  stock = "confirmed" — є на складі (кількість N), "order" — під замовлення.
Запуск: python3 make_quiz.py src/prom_uk.xml docs/np/stock.json docs/np/quiz_base.json docs/np/quiz_catalog.json
"""
import json
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone


def main(prom, stock_path, base_path, dst):
    feed = {}
    for _, o in ET.iterparse(prom):
        if o.tag == "offer":
            try:
                price = float(o.findtext("price") or 0)
            except ValueError:
                price = 0
            feed[o.get("id")] = {"price": price, "old": o.findtext("price_old") or o.findtext("oldprice"),
                                 "available": o.get("available") != "false"}
            o.clear()
    stock = json.load(open(stock_path)).get("s", {})
    base = json.load(open(base_path))
    out = []
    for p in base["products"]:
        q = dict(p)
        f = feed.get(p["id"])
        if f and f["price"] > 0:
            q["price"] = round(f["price"])
            q["priceSource"] = "live"
            try:
                q["oldPrice"] = round(float(f["old"])) if f["old"] else None
            except ValueError:
                q["oldPrice"] = None
        else:  # немає у фіді — ціна зі сторінки сайту (quiz_site_prices.py), інакше база
            q["priceSource"] = "site" if p.get("priceSource") == "site" else "base"
        n = stock.get(p["id"])
        q["stock"] = "confirmed" if n else "order"
        q["qty"] = n or 0
        out.append(q)
    kyiv = datetime.now(timezone.utc) + timedelta(hours=2)
    data = {"catalogDate": kyiv.strftime("%d.%m.%Y %H:%M"), "stockDate": kyiv.strftime("%d.%m.%Y"), "live": True, "products": out}
    json.dump(data, open(dst, "w"), ensure_ascii=False, separators=(",", ":"))
    print("quiz:", len(out), "у наявності:", sum(1 for x in out if x["stock"] == "confirmed"),
          "живі ціни:", sum(1 for x in out if x["priceSource"] == "live"))


if __name__ == "__main__":
    main(*sys.argv[1:5])
