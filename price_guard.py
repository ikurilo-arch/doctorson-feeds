"""Захист від помилкових цін doctorson на маркетплейсах (напр. імпорт XLS зсунув колонки → ціна 980 = код гривні).
Працює з ГОТОВИМИ фідами (docs/...): для матраців з ціною < 3000 ₴ підставляє останню перевірену ціну
з docs/np/good_prices.json; якщо її немає — знімає товар з наявності. Нормальні ціни запам'ятовує.
Запуск: python3 price_guard.py docs/rozetka_uk.xml docs/prom_uk.xml ... docs/monomarket_offers.json docs/google_son.xml"""
import json, re, sys

DB = "docs/np/good_prices.json"
MIN = 3000
try:
    good = json.load(open(DB, encoding="utf-8"))
except Exception:
    good = {}
fixed, off = set(), set()


def is_matt(n):
    n = n.lower()
    return "матрац" in n and not re.search(r"наматрац|топер|чохол", n)


def yml(s):
    def fix(m):
        head, oid, body, tail = m.groups()
        pm = re.search(r"<price>([\d.]+)</price>", body)
        name = (re.search(r"<name(?:_ua)?(?: [^>]*)?>([^<]*)", body) or [None, ""])[1]
        if not pm or oid.startswith("D") or (name and not is_matt(name)) or (not name and oid not in good):
            return m.group(0)   # без назви (фід залишків) — лише товари з відомою ціною
        p = float(pm.group(1))
        if p >= MIN:
            good[oid] = round(p); return m.group(0)
        if oid in good:
            body = body.replace(pm.group(0), "<price>%d</price>" % good[oid], 1)
            body = re.sub(r"<(price_old|oldprice)>[\d.]+</\1>", "", body); fixed.add(oid)
        else:
            head = head.replace('available="true"', 'available="false"')
            body = re.sub(r"<(stock_quantity|quantity_in_stock)>\d+</\1>", r"<\1>0</\1>", body); off.add(oid)
        return head + body + tail
    return re.sub(r'(<offer\b[^>]*\bid="([^"]+)"[^>]*>)(.*?)(</offer>)', fix, s, flags=re.S)


def gfeed(s):
    def fix(m):
        it = m.group(0)
        oid = (re.search(r"<g:id>([^<]+)", it) or [None, ""])[1]
        pm = re.search(r"<g:price>([\d.]+) UAH</g:price>", it)
        if not pm or not is_matt((re.search(r"<g:title>([^<]*)", it) or [None, ""])[1]) or float(pm.group(1)) >= MIN:
            return it
        if oid in good:
            it = it.replace(pm.group(0), "<g:price>%d UAH</g:price>" % good[oid])
            it = re.sub(r"\s*<g:sale_price>[^<]*</g:sale_price>", "", it); fixed.add(oid)
        else:
            it = it.replace("<g:availability>in_stock<", "<g:availability>out_of_stock<"); off.add(oid)
        return it
    return re.sub(r"<item>.*?</item>", fix, s, flags=re.S)


files = sys.argv[1:]
files.sort(key=lambda f: f.endswith(".json"))       # спершу XML (вчать good), потім JSON
for f in files:
    try:
        s = open(f, encoding="utf-8").read()
    except OSError:
        continue
    if f.endswith(".json"):
        d = json.loads(s)
        for r in d.get("data", []):
            c = str(r.get("code"))
            if c in good and (r.get("price") or 0) < MIN and r.get("availability"):
                r["price"] = good[c]; r["old_price"] = None; fixed.add(c)
        s = json.dumps(d, ensure_ascii=False, indent=2)
    elif "<rss" in s[:300]:
        s = gfeed(s)
    else:
        s = yml(s)
    open(f, "w", encoding="utf-8").write(s)
json.dump(good, open(DB, "w", encoding="utf-8"), ensure_ascii=False, sort_keys=True)
print("price guard: виправлено", len(fixed), sorted(fixed), "| знято з наявності", len(off), sorted(off))
