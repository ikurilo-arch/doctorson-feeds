"""Повний каталог DoctorDeco зі сторінок нашого сайту (усі групи, усі бренди, наявність і під замовлення).
Експорт MiruMir для маркетплейсів містить лише картки з галочками — тому фільтри беруть дані звідси.
Обхід акуратний: послідовно, з паузою. Запуск: python3 crawl_deco.py docs/np/deco_catalog.json"""
import json, re, sys, time, urllib.request
from bs4 import BeautifulSoup

BASE = "https://doctordeco.com.ua"
UA = {"User-Agent": "DoctorDeco-catalog-bot/1.0 (own site)"}
PAUSE = 0.6


def get(u, tries=3):
    for k in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60).read().decode("utf-8", "replace")
        except Exception as e:
            if k == tries - 1:
                print("err", u, e); return ""
            time.sleep(3)


def cid_of(html):
    m = re.search(r'data-cat_id="(\d+)"', html)
    return int(m.group(1)) if m else None


def tiles(soup):
    out = []
    for t in soup.select(".js__good_tile"):
        it = t.select_one(".js__good_tile_item.active") or t.select_one(".js__good_tile_item")
        if not it:
            continue
        a = it.select_one("a.good-tile-link")
        img = it.select_one(".good-tile-img-1 img") or it.select_one("img")
        ap = it.select_one(".good-tile-bottom .action-price")
        pr0 = it.select_one(".good-tile-bottom .price") or it.select_one(".price")
        pr, old = (ap, pr0) if ap else (pr0, None)
        st = it.select_one(".good_status")
        stxt = st.get_text(" ", strip=True) if st else ""
        cls = " ".join(st.get("class", [])) if st else ""
        num = lambda x: int(re.sub(r"\D", "", x.get_text())) if x and re.search(r"\d", x.get_text()) else 0
        b = it.select_one(".brand-name")
        out.append({"id": int(it.get("data-id")), "n": a.get_text(" ", strip=True) if a else "", "u": a.get("href") if a else "",
                    "i": img.get("src", "") if img else "", "p": num(pr), "o": num(old), "b": b.get_text(strip=True) if b else "",
                    "av": 0})
    return out


SESSION = {}


def session(url):
    import http.cookiejar
    cj = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    h = op.open(urllib.request.Request(url, headers=UA), timeout=60).read().decode("utf-8", "replace")
    SESSION["op"] = op; SESSION["tok"] = re.search(r'csrf-token" content="([^"]+)', h).group(1)


def load_goods(cid, page, filters=""):
    import urllib.parse
    data = urllib.parse.urlencode({"page": page, "cat_id": cid, "filters": filters, "sorting": "default", "lang": "uk"}).encode()
    for k in range(3):
        try:
            r = SESSION["op"].open(urllib.request.Request(BASE + "/load-goods", data=data, headers=dict(UA, **{
                "X-CSRF-TOKEN": SESSION["tok"], "X-Requested-With": "XMLHttpRequest"})), timeout=60).read()
            return json.loads(r).get("html", "")
        except Exception as e:
            print("err load-goods", cid, page, e); time.sleep(3)
    return ""


def crawl_list(url, cids, path, cat, maxp=300):
    cid = cids[0]
    if not cid:
        return 0
    seen = set()
    for page in range(1, maxp):
        ts = tiles(BeautifulSoup(load_goods(cid, page), "html.parser")); time.sleep(PAUSE)
        ids = {x["id"] for x in ts}
        if not ts or ids <= seen:
            break
        seen |= ids
        for x in ts:
            r = cat.setdefault(x["id"], dict(x, c=[], g=path))
            for c in cids:
                if c and c not in r["c"]:
                    r["c"].append(c)
            if len(path) > len(r["g"]):
                r["g"] = path
    # що є в наявності — фільтр сайту «В наявності»
    got = set()
    for page in range(1, maxp):
        ts = tiles(BeautifulSoup(load_goods(cid, page, "lukvavailablekvdv1ru"), "html.parser")); time.sleep(PAUSE)
        ids = {x["id"] for x in ts}
        if not ts or ids <= got:
            break
        got |= ids
    for i in got:
        if i in cat:
            cat[i]["av"] = 1
    return len(seen)


def main(out):
    session(BASE + "/uk")
    home = BeautifulSoup(get(BASE + "/uk"), "html.parser")
    cat = {}
    root_cids = {}
    for li in home.select(".header-nav-menu-item"):
        rl = li.select_one(".header-nav-menu-link")
        rname = rl.get_text(strip=True) if rl else ""
        if rl and rl.name == "a":       # Картини, Килими (без підменю)
            u = rl.get("href")
            if "catalog?" in u:
                continue
            h = get(u); c = cid_of(h); time.sleep(PAUSE)
            n = crawl_list(u, [c], [rname], cat); print(rname, c, n)
            continue
        for item in li.select(".header-nav-hover-item"):
            t = item.select_one(".header-nav-hover-title")
            gname = t.get_text(" ", strip=True) if t else ""
            if re.search(r"в наявності", gname, re.I):
                continue
            ga = t.select_one("a[href]") if t else None
            kids = item.select("a.menu-children-link")
            gcid = None
            if ga and not kids:                       # група без підкатегорій
                u = ga.get("href"); h = get(u); gcid = cid_of(h); time.sleep(PAUSE)
                n = crawl_list(u, [gcid], [rname, gname], cat); print(rname, "/", gname, gcid, n)
                continue
            for k in kids:
                u = k.get("href"); lname = k.get_text(" ", strip=True)
                if not u or "filters=" in u:
                    continue
                h = get(u); lc = cid_of(h); time.sleep(PAUSE)
                n = crawl_list(u, [lc], [rname, gname, lname], cat); print(rname, "/", gname, "/", lname, lc, n)
    items = list(cat.values())
    print("без ціни (Ціну уточнюйте):", sum(1 for x in items if x["p"] <= 0))
    json.dump({"t": int(time.time()), "d": items}, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print("catalog:", len(items), "в наявності:", sum(x["av"] for x in items))


if __name__ == "__main__":
    main(sys.argv[1])
