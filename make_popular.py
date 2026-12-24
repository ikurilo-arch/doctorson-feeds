"""«Популярні товари» на doctorson за справжніми продажами.

Сервер-посередник (mono-worker, /popular) рахує продажі за 30 днів: замовлення з сайту
+ продажі з маркетплейсів, які Ігор пише боту («продано Absoli 160»).
Тут назви з продажів зіставляються з товарами фіду Prom сайту (ціна, фото, посилання)
і пишуться в docs/np/popular.json для np-widget.js.
Запуск: python3 make_popular.py src/prom_uk.xml docs/np/popular.json [файл_продажів.json]
"""
import json
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET

API = "https://broad-shape-c597doctor-mono-parts.i-kurilo.workers.dev/popular?site=son&days=30"
STOP = {"матрац", "матраца", "матрас", "пружинний", "безпружинний", "ортопедичний", "ортопедичний", "двосторонній",
        "подушка", "наматрацник", "наматрацники", "топер", "см", "через", "сайт", "моно", "mono", "prom", "proson",
        "rozetka", "розетка", "монобанк", "monomarket", "ефектом", "з", "для", "the"}
SIZE_RE = re.compile(r"(\d{2,3})\s*[xх×*]\s*(\d{2,3})")


def words(s):
    return {w for w in re.findall(r"[a-zа-щьюяіїєґ']{3,}", (s or "").lower().replace("’", "'")) if w not in STOP}


def size_of(s):
    m = SIZE_RE.search(s or "")
    if m:
        return m.group(1) + "x" + m.group(2)
    m = re.search(r"\b(70|80|90|120|140|150|160|180|200)\b", s or "")
    return m.group(1) + "x" if m else None


def model_key(url):
    return re.sub(r"-\d{2,3}-(?:x|h|х)-\d{2,3}.*$", "", (url or "").rstrip("/").split("/")[-1])


def load_items(src):
    items = []
    for o in ET.parse(src).getroot().iter("offer"):
        n = (o.findtext("name") or "").strip()
        try:
            p = float(o.findtext("price") or 0)
        except ValueError:
            p = 0
        if not p or not n:
            continue
        items.append({"id": o.get("id"), "n": n, "u": (o.findtext("url") or "").replace("doctorson.com.ua/catalog/", "doctorson.com.ua/uk/catalog/"),
                      "p": round(p), "i": (o.findtext("picture") or "").replace("/storage/market/small/", "/storage/market/thumb/"),
                      "a": o.get("available") == "true", "w": words(n), "s": size_of(n)})
    return items


def match(name, items):
    q = words(name)
    if not q:
        return None
    qs = size_of(name)
    best, bs = None, 0
    for x in items:
        hit = len(q & x["w"])
        if not hit:
            continue
        sc = hit / len(q) + 0.15 * hit / max(1, len(x["w"]))
        if qs and x["s"] and (x["s"] == qs or (qs.endswith("x") and x["s"].startswith(qs))):
            sc += 0.1
        if x["a"]:
            sc += 0.05
        if sc > bs:
            best, bs = x, sc
    return best if bs >= 0.6 else None


def main(src, dst, sales_file=None):
    if sales_file:
        sales = json.load(open(sales_file, encoding="utf-8"))
    else:
        try:
            with urllib.request.urlopen(urllib.request.Request(API, headers={"User-Agent": "doctorson-feeds"}), timeout=30) as r:
                sales = json.load(r)
        except Exception as e:  # сервер ще старої версії або недоступний — блок лишається як є
            print("popular: немає даних продажів (" + str(e) + ") — файл не змінюю")
            return
    if not sales.get("ok"):
        print("popular: сховище продажів ще не підключене — файл не змінюю")
        return
    items = load_items(src)
    agg = {}
    for s in sales.get("items", []):
        x = match(s["n"], items)
        if not x:
            print("popular: не знайшов товар для", s["n"])
            continue
        k = model_key(x["u"])
        a = agg.setdefault(k, {"c": 0, "x": None})
        a["c"] += s["c"]
        # картка: проданий розмір, якщо він у наявності; інакше будь-який наявний розмір моделі
        if not a["x"]:
            alt = [y for y in items if model_key(y["u"]) == k and y["a"]]
            a["x"] = x if x["a"] else (sorted(alt, key=lambda y: (y["s"] != "160x200", y["p"]))[0] if alt else None)
    top = [dict({k: v for k, v in a["x"].items() if k in ("id", "n", "u", "p", "i")}, c=a["c"])
           for a in sorted(agg.values(), key=lambda a: -a["c"]) if a["x"]][:8]
    # Ігор 24.12: поки продажів мало — блок не порожніє: лишаємо попередні позиції й доповнюємо ними до 3+
    try:
        prev = json.load(open(dst, encoding="utf-8")).get("son", [])
    except Exception:
        prev = []
    have = {model_key(t["u"]) for t in top}
    for t in prev:
        if len(top) >= 3:
            break
        if model_key(t["u"]) not in have:
            top.append(t); have.add(model_key(t["u"]))
    if not top:
        print("popular: продажів немає й попереднього списку немає — файл не змінюю")
        return
    with open(dst, "w", encoding="utf-8") as f:
        json.dump({"son": top}, f, ensure_ascii=False, separators=(",", ":"))
    print("popular:", [(t["n"], t["c"]) for t in top])


if __name__ == "__main__":
    main(*sys.argv[1:4])
