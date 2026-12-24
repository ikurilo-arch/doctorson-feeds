"""Живий каталог для квізу «Smart Match» (doctorsonsmartmatchv4.html на сайті).

База характеристик моделей — docs/np/quiz_base.json (з квізу v3: тип, жорсткість, висота, навантаження…).
Кожні 3 год оновлюємо ціну з фіду сайту (prom_uk.xml) і наявність з docs/np/stock.json:
  stock = "confirmed" — є на складі (кількість N), "order" — під замовлення.
Запуск: python3 make_quiz.py src/prom_uk.xml docs/np/stock.json docs/np/quiz_base.json docs/np/quiz_catalog.json
"""
import json
import os
import re
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone


WARRANTY = {"емм": 12, "emm": 12, "emm ukraine": 12, "сонлайн": 12, "fdm": 24, "silence": 24, "karibian descanso": 36, "lordflex's": 120, "brn": 24, "jbm": 24}
COUNTRY = {"lordflex's": "Італія", "fdm": "Туреччина", "silence": "Туреччина",  # FDM, Silence — Ігор 24.12.2026
           "karibian descanso": "Іспанія", "emm ukraine": "Україна", "emm": "Україна", "емм": "Україна",
           "brn": "Туреччина", "jbm": "Китай"}  # BRN, JBM — Ігор 24.12.2026


def model_slug(url):
    slug = url.split("?")[0].rstrip("/").split("/")[-1]
    return re.sub(r"-\d{2,3}-(?:x|h|х)-\d{3}(?:-[a-z0-9]{2})?$", "", slug)


FIRM_KEY = (("жорстк", "firm"), ("м'як", "soft"), ("м’як", "soft"), ("середн", "medium"))


def make_compare(products, dst, date, feed=None, stock=None):
    """Порівняння матраців на сайті (np-widget.js): модель -> характеристики + розміри з ціною й наявністю."""
    models, idx = {}, {}
    for p in products:
        if p.get("child"):
            continue
        k = model_slug(p["url"])
        m = models.get(k)
        if not m:
            b = (p.get("brand") or "").lower().replace("’", "'")
            m = models[k] = {"n": re.sub(r"\s+\d{2,3}\s*[×x]\s*\d{2,3}.*$", "", p["name"]).strip(), "b": p.get("brand") or "",
                             "t": p.get("type"), "f": p.get("firmness") or [], "h": p.get("height"), "l": p.get("load"),
                             "ft": p.get("features") or [], "mat": p.get("material") or "", "pk": p.get("pocket") or "",
                             "img": p.get("image") or "", "w": WARRANTY.get(b), "c": COUNTRY.get(b), "s": {}}
        if not m["l"] and p.get("load"):
            m["l"] = p["load"]
        if not m["img"] and p.get("image"):
            m["img"] = p["image"]
        idx[p["url"].split("?")[0].rstrip("/").split("/")[-1]] = k
        m["s"][p["size"]] = [p["id"], p["price"], p.get("oldPrice"), 1 if p["stock"] == "confirmed" else 0, p.get("qty") or 0, p["url"]]
    # матраци з фіду сайту, яких немає в базі квізу (нові моделі, напр. EMM Melange)
    known = {p["id"] for p in products}
    for fid, f in (feed or {}).items():
        nm = f["name"]
        if fid in known or f["price"] <= 0 or not re.match(r"(Пружинний|Безпружинний|Ортопедичний)?\s*матрац", nm, re.I) \
                or re.search(r"(?i)наматрац|підматрац|топер|дитяч", nm):
            continue
        sz = re.search(r"(\d{2,3})\s*[×x]\s*(\d{2,3})", nm)
        if not sz:
            continue
        size = f"{sz.group(1)}×{sz.group(2)}"
        base = re.sub(r"\s+\d{2,3}\s*[×x]\s*\d{2,3}.*$", "", nm).strip()
        k = "f-" + re.sub(r"[^a-z0-9а-яіїєґ]+", "-", base.lower()).strip("-")
        par = f["par"]
        m = models.get(k)
        if not m:
            b = f["vendor"].lower().replace("’", "'")
            tp = par.get("Тип матраца", "") or nm
            fr = (par.get("Жорсткість матраца") or "").lower()
            h = re.search(r"\d+", par.get("Висота матраца") or "")
            m = models[k] = {"n": base, "b": f["vendor"], "t": "foam" if "безпружин" in tp.lower() else "spring",
                             "f": [v for key, v in FIRM_KEY if key in fr][:1], "h": int(h.group(0)) if h else None, "l": None,
                             "ft": [], "mat": "", "pk": "", "img": f["img"], "w": WARRANTY.get(b), "c": COUNTRY.get(b), "s": {}}
        try:
            old = round(float(f["old"])) if f["old"] else None
        except ValueError:
            old = None
        q = (stock or {}).get(fid) or 0
        url = f["url"].replace("doctorson.com.ua/catalog/", "doctorson.com.ua/uk/catalog/")
        idx[url.rstrip("/").split("/")[-1]] = k
        m["s"][size] = [fid, round(f["price"]), old, 1 if q else 0, q, url]
    # фото — з актуального фіду (у базі квізу частина старих посилань дає 404)
    for m in models.values():
        for sz in m["s"].values():
            f = (feed or {}).get(sz[0])
            if f and not m["b"] and f.get("vendor"):   # бренд порожній у базі квізу (напр. FDM Laguna) — беремо з фіду
                m["b"] = f["vendor"]
                bb = m["b"].lower().replace("’", "'")
                m["w"] = m.get("w") or WARRANTY.get(bb)
                m["c"] = m.get("c") or COUNTRY.get(bb)
            if f and f.get("img") and "doctorson.com.ua" in f["img"]:
                m["img"] = f["img"]
                break
    # характеристики з описів на сайті (scrape_specs.py -> docs/np/model_specs.json)
    try:
        spec = json.load(open(os.path.join(os.path.dirname(dst), "model_specs.json"), encoding="utf-8"))
    except Exception:
        spec = {}
    for k, m in models.items():
        sp = spec.get(k) or {}
        if sp.get("l"):
            m["l"] = sp["l"]
        if sp.get("h"):
            m["h"] = sp["h"]
        if sp.get("f"):
            m["f"] = [sp["f"]]
        if sp.get("img") and "doctorson.com.ua" in sp["img"]:
            m["img"] = sp["img"]
        if sp.get("mat"):
            m["mt"] = sp["mat"]
        if sp.get("pk"):
            m["pk"] = sp["pk"]
        for x in sp.get("ft") or []:
            if x not in m["ft"]:
                m["ft"].append(x)
        if sp.get("w") and not m.get("w"):
            m["w"] = sp["w"]
        if sp.get("c") and not m.get("c"):
            m["c"] = sp["c"]
    json.dump({"date": date, "m": models, "u": idx}, open(dst, "w"), ensure_ascii=False, separators=(",", ":"))
    print("compare:", len(models), "моделей")


def main(prom, stock_path, base_path, dst):
    feed = {}
    for _, o in ET.iterparse(prom):
        if o.tag == "offer":
            try:
                price = float(o.findtext("price") or 0)
            except ValueError:
                price = 0
            feed[o.get("id")] = {"price": price, "old": o.findtext("price_old") or o.findtext("oldprice"),
                                 "available": o.get("available") != "false", "name": o.findtext("name") or "",
                                 "url": o.findtext("url") or "", "vendor": o.findtext("vendor") or "",
                                 "img": o.findtext("picture") or "",
                                 "par": {(x.get("name") or ""): (x.text or "") for x in o.findall("param")}}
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
    make_compare(out, os.path.join(os.path.dirname(dst), "compare.json"), data["catalogDate"], feed, stock)
    print("quiz:", len(out), "у наявності:", sum(1 for x in out if x["stock"] == "confirmed"),
          "живі ціни:", sum(1 for x in out if x["priceSource"] == "live"))


if __name__ == "__main__":
    main(*sys.argv[1:5])
