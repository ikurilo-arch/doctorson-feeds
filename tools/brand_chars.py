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


NL = {"Socket type": "Джерело світла", "Number of sockets": "Кількість ламп", "Maximum bulb wattage (W)": "Потужність",
      "Dimmable?": "Технічні особливості", "IP degree": "Рівень захисту", "Brightness of light (Lumen)": "Світловий потік",
      "Colour temperature (Kelvin)": "Кольорова температура", "Light source incl.": "Лампи у комплекті",
      "Height (cm)": "Висота", "Width (cm)": "Ширина", "Length (cm)": "Довжина", "Shade Diameter (cm)": "Діаметр",
      "Length of the cable (cm)": "Довжина дроту", "Switch placement": "Особливості", "Primary material": "Матеріал", "Colour": "Колір"}
NL_VAL = {"Metal": "Метал", "Glass": "Скло", "Wood": "Дерево", "Plastic": "Пластик", "Aluminium": "Алюміній", "Steel": "Сталь",
          "Textile": "Тканина", "Paper": "Папір", "Ceramic": "Кераміка", "Black": "Чорний", "White": "Білий", "Brass": "Латунь",
          "Grey": "Сірий", "Gold": "Золотий", "Chrome": "Хром", "Clear": "Прозорий", "Opal": "Опал", "Brown": "Коричневий",
          "Beige": "Бежевий", "Green": "Зелений", "Blue": "Синій", "Galvanized": "Оцинкований", "Anthracite": "Антрацит"}


def nl_chars(sku):
    j = json.loads(get(f"https://www.nordlux.com/umbraco/api/ProductSearch/GetProductsFromVariantSkus?q={sku}&isocode=en-GB"))
    r = [x for x in j.get("productResults") or [] if x.get("variantSku") == sku]
    if not r:
        return []
    time.sleep(1.1)
    s = get("https://www.nordlux.com" + r[0]["productPageUrl"])
    t = re.sub(r"<script.*?</script>|<style.*?</style>", "", s, flags=re.S)
    cells = [c.strip() for c in html.unescape(re.sub(r"<[^>]+>", "|", t)).split("|") if c.strip()]
    try:
        i = cells.index("Item Number")
    except ValueError:
        return []
    out, seen = [], set()
    for k, v in zip(cells[i:], cells[i + 1:]):
        n = NL.get(k)
        if not n or n in seen:
            continue
        if n == "Джерело світла":
            v = "LED (вбудований)" if v.upper().startswith("LED") else v
        elif n == "Потужність":
            v = f"max {v} W"
        elif n == "Технічні особливості":
            if not v.startswith("Yes"):
                continue
            v = "Димірування"
        elif n == "Лампи у комплекті":
            v = "Купуються окремо" if v.startswith("Not") else "Так"
        elif n == "Особливості":
            v = {"On the cable": "Вимикач на дроті", "On the product": "Вимикач на корпусі", "On the lamp": "Вимикач на корпусі"}.get(v)
            if not v:
                continue
        elif n in ("Висота", "Ширина", "Довжина", "Діаметр", "Довжина дроту"):
            v = v + " cm"
        elif n == "Світловий потік":
            v = v.split(".")[0] + " lm"
        else:
            v = NL_VAL.get(v, v)
        seen.add(n); out.append([n, v])
    return out


def trio_chars(art):
    """Trio / RL: службові мітки сторінки products.trio-lighting.com (socket-e14, feature-ip20, feature-lamps-not-included…)."""
    s = get(f"https://products.trio-lighting.com/{art}/")
    m = re.search(r'class="site-main article-[^"]*artno-' + re.escape(art.lower()) + r'[^"]*"', s)
    if not m:
        return []
    c = m.group(0).split()
    out = []
    so = [x[7:].upper().replace("GU53", "GU5.3") for x in c if x.startswith("socket-")]
    if so:
        out.append(["Джерело світла", "LED (вбудований)" if so[0] == "LED" else so[0]])
    ip = [x[8:].upper() for x in c if re.fullmatch(r"feature-ip\d\d", x)]
    if ip:
        out.append(["Рівень захисту", ip[0]])
    if "feature-lamps-not-included" in c:
        out.append(["Лампи у комплекті", "Купуються окремо"])
    elif "feature-lamps-included" in c or (so and so[0] == "LED"):
        out.append(["Лампи у комплекті", "Так"])
    if any("dimm" in x for x in c if x.startswith("feature-")):
        out.append(["Технічні особливості", "Димірування"])
    f = []
    if "feature-cable-switch" in c:
        f.append("Вимикач на дроті")
    if any("remote" in x for x in c if x.startswith("feature-")):
        f.append("Пульт дистанційного керування")
    if any("touch" in x for x in c if x.startswith("feature-")):
        f.append("Сенсорне керування")
    if f:
        out.append(["Особливості", ", ".join(f)])
    return out if len(out) >= 2 else []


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
    nl = [(o.get("id"), re.sub(r"\D", "", o.findtext("vendor_code") or "")) for o in ET.parse(feed).getroot().iter("offer")
          if (o.findtext("vendor") or "").strip() == "Nordlux" and o.get("id") not in res]
    n = 0
    for oid, sku in nl:
        try:
            ch = nl_chars(sku) if len(sku) >= 8 else []
        except Exception:
            continue          # мережа — спробуємо наступного разу
        res[oid] = ch; n += bool(ch)
        time.sleep(1.1)
        if len(res) % 50 == 0:
            json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    if nl:
        print("Nordlux:", len(nl), "нових, з характеристиками", n)
    tr = [(o.get("id"), (o.findtext("vendor_code") or "").strip()) for o in ET.parse(feed).getroot().iter("offer")
          if (o.findtext("vendor") or "").strip() == "Trio" and o.get("id") not in res]
    n = 0
    for oid, art in tr:
        try:
            ch = trio_chars(art) if art else []
        except Exception:
            ch = []   # 404 / мережа
        res[oid] = ch; n += bool(ch)
        time.sleep(1.1)
        if len(res) % 50 == 0:
            json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    if tr:
        print("Trio:", len(tr), "нових, з характеристиками", n)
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
