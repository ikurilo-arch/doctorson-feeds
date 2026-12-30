"""Характеристики світильників DoctorDeco з офіційних сайтів брендів (там, де на нашому сайті таблиця порожня).
TK Lighting: www.tklighting.pl (robots: Crawl-delay 1, ClaudeBot Allow) — таблиця «Dane techniczne».
Результат: docs/deco/brand_chars.json {offer_id: [[назва UA, значення], ...]} — для блоку «Чи підійде вам» і фідів.
Запуск: python3 tools/brand_chars.py docs/deco/rozetka_uk.xml docs/deco/brand_chars.json
"""
import html, json, os, re, sys, time, urllib.request
import xml.etree.ElementTree as ET

UA = {"User-Agent": "Mozilla/5.0 (DoctorDeco feed-bot)"}
get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60).read().decode("utf-8", "ignore")

PL = {"Typ źródła światła": "Джерело світла", "Ilość źródeł światła": "Кількість ламп", "Moc": "Потужність",
      "Źródło światła w komplecie": "Лампи у комплекті", "IP": "Рівень захисту", "Szerokość (cm)": "Ширина",
      "Wysokość (cm)": "Висота", "Długość (cm)": "Довжина", "Średnica (cm)": "Діаметр", "Wysokość max (cm)": "Висота",
      "Strumień świetlny": "Світловий потік", "Temperatura barwowa": "Кольорова температура",
      "Ściemnialna": "Димірування", "Materiał": "Матеріал", "Kolor": "Колір", "Materiał klosza": "Матеріал плафона", "Kolor klosza": "Колір плафона"}
VAL = {"Tak": "Так", "Nie": "Купуються окремо", "Czarny": "Чорний", "Biały": "Білий", "Złoty": "Золотий", "Szary": "Сірий",
       "Szkło": "Скло", "Stal lakierowana": "Сталь фарбована", "Stal": "Сталь", "Drewno": "Дерево", "Tkanina": "Тканина",
       "Mosiądz": "Латунь", "Chrom": "Хром", "Grafitowy": "Графітовий", "Beżowy": "Бежевий", "Brązowy": "Коричневий",
       "Przezroczysty": "Прозорий", "Zielony": "Зелений", "Niebieski": "Синій", "Różowy": "Рожевий", "Aluminium": "Алюміній",
       "Len": "Льон", "Rattan": "Ротанг", "Mleczny": "Молочний", "Srebrny": "Сріблястий", "Plastik": "Пластик"}


def tk_index():
    urls = []
    for i in range(1, 15):
        try:
            x = get(f"https://www.tklighting.pl/console/integration/execute/name/GoogleSitemap/list/products/locale/pl_PL/page/{i}")
        except Exception:
            break
        u = re.findall(r"<loc>([^<]+)</loc>", x)
        if not u:
            break
        urls += u
        time.sleep(1.1)
    idx = {}
    for u in urls:
        m = re.search(r"-(\d{3,5})(?:-tk-lighting)?(?:/\d+)?/?$", u)
        if m:
            idx.setdefault(m.group(1), u)
    return idx


def tk_chars(url):
    s = get(url)
    t = re.sub(r"<script.*?</script>|<style.*?</style>", "", s, flags=re.S)
    x = " ".join(html.unescape(re.sub(r"<[^>]+>", " | ", t)).split())
    i, j = x.find("Dane techniczne"), x.find("Bezpieczeństwo")
    if i < 0:
        return []
    cells = [c.strip() for c in x[i + 15:j if j > i else i + 3000].split("|") if c.strip()]
    out, seen = [], set()
    for k, v in zip(cells[::2], cells[1::2]):
        if k in PL and PL[k] not in seen:
            v = VAL.get(v, v)
            if PL[k] == "Димірування":
                if v != "Так":
                    continue
                v = "Димірування"
            if PL[k] == "Рівень захисту" and not v.upper().startswith("IP"):
                v = "IP" + v
            if PL[k] in ("Ширина", "Висота", "Довжина", "Діаметр"):
                v = v.replace(",", ".") + " cm"
            seen.add(PL[k]); out.append([PL[k], v])
    return out


def main(feed, out):
    res = json.load(open(out, encoding="utf-8")) if os.path.exists(out) else {}
    todo = [(o.get("id"), (o.findtext("vendor_code") or "").strip()) for o in ET.parse(feed).getroot().iter("offer")
            if re.search(r"^TK", o.findtext("vendor") or "") and o.get("id") not in res]
    if todo:
        idx = tk_index()
        n = 0
        for oid, code in todo:
            u = idx.get(re.sub(r"\D", "", code))
            if not u:
                res[oid] = []   # немає на сайті бренду — не шукаємо щоразу
                continue
            try:
                ch = tk_chars(u)
            except Exception:
                ch = []
            res[oid] = ch; n += bool(ch)
            time.sleep(1.1)
        print("TK:", len(todo), "нових, з характеристиками", n)
    json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))


def widget_map(feed, chars_path, out):
    """Для блоку «Чи підійде вам»: шлях сторінки товару → характеристики (docs/np/deco_chars.json)."""
    ch = json.load(open(chars_path, encoding="utf-8")) if os.path.exists(chars_path) else {}
    res = {}
    for o in ET.parse(feed).getroot().iter("offer"):
        v = ch.get(o.get("id"))
        u = re.sub(r"^https?://[^/]+(/uk|/ru)?", "", o.findtext("url") or "")
        if v and u:
            res[u] = v
    json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print("deco_chars:", len(res))


if __name__ == "__main__":
    if sys.argv[1] == "--widget":
        widget_map(*sys.argv[2:5])
    else:
        main(sys.argv[1], sys.argv[2])
