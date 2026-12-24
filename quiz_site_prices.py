"""Ціни зі сторінок doctorson для моделей квізу, яких немає у фіді сайту (Lordflex та ін.).
Сторінка товару містить усі розміри моделі з ціною й акційною ціною (data-good_c_price / data-good_c_action_price),
тож на модель досить одного запиту. Запити послідовні з паузою — не навантажуємо сайт.
Запуск: python3 quiz_site_prices.py docs/np/quiz_base.json [prom_uk.xml]
"""
import html, json, re, sys, time, urllib.request
import xml.etree.ElementTree as ET


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 doctorson-feeds"})
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            return r.read().decode("utf-8", "replace")
    except Exception as e:
        return None if "404" in str(e) else ""


def main(base_path, prom=None):
    base = json.load(open(base_path))
    in_feed = set()
    if prom:
        for _, o in ET.iterparse(prom):
            if o.tag == "offer":
                in_feed.add(o.get("id")); o.clear()
    todo = {p["id"]: p for p in base["products"] if p["id"] not in in_feed}
    got, gone = {}, set()
    for pid, p in list(todo.items()):
        if pid in got or pid in gone:
            continue
        page = fetch(p["url"])
        time.sleep(1.2)
        if page is None:
            gone.add(pid); continue
        if not page:
            continue
        for m in re.finditer(r'data-good_id="(\d+)"[^>]*?data-good_c_price="([\d.]+)"(?:[^>]*?data-good_c_action_price="([\d.]+)")?', page, re.S):
            got[m.group(1)] = (float(m.group(2)), float(m.group(3)) if m.group(3) else None)
        if pid not in got:  # товар без варіантів: ціна з першого input форми
            m = re.search(r'name="good_id"\s+value="%s"' % pid, page)
    n = 0
    for p in base["products"]:
        if p["id"] in got:
            price, action = got[p["id"]]
            if action and action < price:
                p["price"], p["oldPrice"] = round(action), round(price)
            else:
                p["price"], p["oldPrice"] = round(price), None
            p["priceSource"] = "site"
            n += 1
    base["products"] = [p for p in base["products"] if p["id"] not in gone]
    json.dump(base, open(base_path, "w"), ensure_ascii=False, separators=(",", ":"))
    print("оновлено цін:", n, "прибрано (404):", len(gone), "без даних:", len(todo) - n - len(gone))


if __name__ == "__main__":
    main(*sys.argv[1:3])
