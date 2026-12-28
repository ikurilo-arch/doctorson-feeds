"""Дані для «Підбору подарунка» на обох сайтах (np-widget.js читає docs/np/gifts.json, відкривається за #podarunok).
Беремо лише товари в наявності з фото, кожному ставимо, кому він пасує як подарунок.
Запуск: python3 make_gifts.py <doctorson rozetka_uk.xml сайту> <docs/deco/rozetka_uk.xml> docs/np/gifts.json"""
import io, json, os, re, sys, time, urllib.request
import xml.etree.ElementTree as ET

# кому: m — мамі / жінці, d — татові / чоловікові, l — коханій людині, c — колезі, h — на новосілля, s — собі
DECO_RULES = [  # (шаблон шляху категорії, теги, мін. ціна)
    (r"Годинники", "mdchs", 0),
    (r"Настільні лампи", "mdlchs", 0),
    (r"Торшери / (Стійка|Тринога|Г-подібний)", "mdhs", 0),
    (r"Бра / Декоративне$", "mlhs", 0),
    (r"Аксесуари / (Декор|Вази|Декоративні квіти|Горщики)", "mlchs", 0),
    (r"Аксесуари / Картини", "mlhs", 0),
    (r"Аксесуари / Дзеркала", "mhs", 0),
    (r"Меблі / Крісла", "mdhs", 0),
    (r"Меблі / Пуфи", "mhs", 0),
    (r"Меблі / Журнальні столики", "hs", 0),
    (r"^Килими", "hs", 0),
]
SON_RULES = [
    (r"Подушки", "mdlchs", 0),
    (r"Наматрацники|Топери|Ковдри|Пледи", "mdlhs", 0),
    (r"матраци", "mdlhs", 5000),
]


# Креслення з розмірами замість фото (часто в Trio): тонкі лінії зникають після «звуження» маски,
# у справжнього фото лишається суцільний предмет. Результат кешуємо: docs/np/pic_check.json
CACHE_PATH = os.path.join(os.path.dirname(os.path.abspath(sys.argv[3])), "pic_check.json")
try:
    CACHE = json.load(open(CACHE_PATH))
except Exception:
    CACHE = {}
BUDGET = [1500]


def is_drawing(url):
    if url in CACHE:
        return drawn(CACHE[url])
    if BUDGET[0] <= 0:
        return False
    BUDGET[0] -= 1
    try:
        from PIL import Image, ImageFilter
        raw = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (feeds)"}), timeout=20).read()
        g = Image.open(io.BytesIO(raw)).convert("L").resize((400, 400))
        m = g.point(lambda v: 255 if v < 225 else 0)
        a = m.histogram()[255]; b = m.filter(ImageFilter.MinFilter(5)).histogram()[255]
        # [частка «товстих» пікселів серед нефонових, частка нефонових]: тонкий білий світильник на білому
        # теж «тонкий», але займає < 2% кадру — це фото, не креслення
        CACHE[url] = [round(b / a, 3) if a else 1.0, round(a / 160000, 4)]
        time.sleep(0.1)
    except Exception:
        return False
    return drawn(CACHE[url])


def drawn(v):
    return v[0] < 0.1 and v[1] >= 0.02 if isinstance(v, list) else v < 0.1


def cats_of(root):
    cats = {c.get("id"): (c.text or "", c.get("parentId")) for c in root.iter("category")}
    def path(i):
        p = []
        while i in cats and len(p) < 8:
            p.append(cats[i][0]); i = cats[i][1]
        return " / ".join(reversed(p))
    return path


def collect(src, rules, site, skip_d):
    root = ET.parse(src).getroot()
    path = cats_of(root)
    out, seen = [], set()
    for o in root.iter("offer"):
        oid = o.get("id", "")
        if skip_d and oid.startswith("D"):
            continue
        if o.get("available") == "false" or int(float(o.findtext("stock_quantity") or 0)) <= 0:
            continue
        url = o.findtext("url") or ""
        name = (o.findtext("name_ua") or o.findtext("name") or "").strip()
        try:
            price = int(float(o.findtext("price") or 0))
        except ValueError:
            price = 0
        if not (o.findtext("picture") and url and name and price > 0) or re.search("сертиф", name, re.I):
            continue
        cp = path(o.findtext("categoryId"))
        tags = next((t for rx, t, mn in rules if re.search(rx, cp) and price >= mn), None)
        if not tags:
            continue
        # одна позиція на модель: розміри й кольори однієї моделі не забивають видачу
        key = re.sub(r"\s+\d{2,3}\s*[×xх]\s*\d{2,3}.*$", "", name).lower()
        key = re.sub(r"\s+(чорний|білий|сірий|бежевий|золотий|латунь|хром|black|white)\b.*$", "", key)
        if key in seen:
            continue
        pic = next((p.text for p in o.findall("picture") if p.text and not is_drawing(p.text)), "")
        if not pic:
            continue
        seen.add(key)
        out.append([site, name, price, url, pic, tags, cp.split(" / ")[-1]])
    return out


son = collect(sys.argv[1], SON_RULES, "s", True)
deco = collect(sys.argv[2], DECO_RULES, "d", False)
json.dump({"items": son + deco}, open(sys.argv[3], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
json.dump(CACHE, open(CACHE_PATH, "w"), separators=(",", ":"))
print("gifts:", len(son), len(deco), "drawings:", sum(drawn(v) for v in CACHE.values()))
print("gifts: son", len(son), "deco", len(deco))
