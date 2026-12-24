"""Характеристики матраців з описів на сторінках doctorson (навантаження, висота, матеріали, блок, країна).
Запуск вручну: python3 scrape_specs.py docs/np/compare.json docs/np/model_specs.json
Сторінки беруться по одній з паузою — сайт не навантажуємо."""
import html, json, re, sys, time, urllib.request

MATS = [("memory", "Memory-піна"), ("мемор", "Memory-піна"), ("латекс", "Латекс"), ("latex", "Латекс"),
        ("кокос", "Кокосове волокно"), ("coco", "Кокосове волокно"), ("hr foam", "HR-піна"), ("hr-пін", "HR-піна"),
        ("high density", "HR-піна"), ("waterform", "Waterform"), ("argan", "Піна з аргановою олією"),
        ("aloe", "Aloe Vera"), ("алое", "Aloe Vera"), ("гел", "Гелева піна"), ("gel", "Гелева піна"),
        ("бамбук", "Бамбук"), ("bamboo", "Бамбук"), ("вовн", "Вовна"), ("wool", "Вовна"), ("кашемір", "Кашемір"),
        ("cashmere", "Кашемір"), ("шовк", "Шовк"), ("silk", "Шовк"), ("бавовн", "Бавовна"), ("cotton", "Бавовна"),
        ("льон", "Льон"), ("tencel", "Tencel"), ("віскоз", "Віскоза"), ("струтто", "Струттофайбер"), ("strutto", "Струттофайбер")]
COUNTRIES = [("італ", "Італія"), ("іспан", "Іспанія"), ("україн", "Україна"), ("польщ", "Польща"), ("німеч", "Німеччина")]


def text_of(url):
    req = urllib.request.Request(url, headers={"User-Agent": "doctorson-feeds"})
    s = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "ignore")
    og = re.search(r'property="og:image"\s+content="([^"]+)"', s) or re.search(r'class="good-page__img[^>]*?src="([^"]+)"', s)
    text_of.img = og.group(1) if og else ""
    i = s.find("Опис товару")
    s = s[i:i + 60000] if i >= 0 else s
    s = re.sub(r"<script.*?</script>|<style.*?</style>", " ", s, flags=re.S)
    t = html.unescape(re.sub(r"<[^>]+>", " ", s))
    for stop in ("Схожі товари", "Відгуки", "Вам також", "Популярні товари"):
        j = t.find(stop)
        if j > 200:
            t = t[:j]
    return re.sub(r"\s+", " ", t)


def block(t):
    """Блок «Характеристики - Тип: … - Висота: …» з опису -> {ключ: значення}."""
    i = t.find("Характеристики - ")
    if i < 0:
        return {}
    b = t[i + 17:i + 900]
    for stop in ("Кому ", "Коєфіцієнт", "Коефіцієнт", "Купуйте", "Чому "):
        j = b.find(stop)
        if j > 0:
            b = b[:j]
    out = {}
    for part in re.split(r"\s+-\s+", b):
        if ":" in part:
            k, v = part.split(":", 1)
            if len(k) < 40:
                out[k.strip().lower()] = v.strip().rstrip(".")
    return out


def parse(t):
    bl = block(t)
    low = t.lower()
    r = {}
    if bl:
        def g(*keys):
            return next((v for k, v in bl.items() if any(x in k for x in keys)), "")
        m = re.search(r"(\d{2,3})\s*кг", g("навантаж").lower())
        if m:
            r["l"] = int(m.group(1))
        m = re.search(r"(\d{1,2}(?:[.,]\d)?)", g("висот"))
        if m:
            h = float(m.group(1).replace(",", ".")); r["h"] = int(h) if h == int(h) else h
        fr = g("жорстк").lower()
        m = re.search(r"(\d)\s*/\s*5", fr)
        if m:
            n = int(m.group(1)); r["f"] = "soft" if n <= 2 else ("medium" if n == 3 else "firm")
        elif fr:
            r["f"] = "soft" if "м" == fr[:1] or "нижче" in fr else ("firm" if ("вище" in fr or "жорстк" in fr or "висок" in fr) else "medium")
        fill = (g("наповн", "склад", "матеріал") + " " + g("чохол")).lower()
        mats = []
        for k, v in MATS:
            if k in fill and v not in mats:
                mats.append(v)
        if mats:
            r["mat"] = mats
        ft = []
        cv = g("чохол").lower()
        if "знімн" in cv and "незнімн" not in cv:
            ft.append("removable")
        allv = " ".join(bl.values()).lower()
        if re.search(r"\d\s*зон|зонн", allv):
            ft.append("zones")
        if "двосторон" in allv:
            ft.append("two_sided")
        if ft:
            r["ft"] = ft
        pk = g("пружин", "блок")
        if pk and "без" not in pk.lower():
            r["pk"] = pk
        m = re.search(r"(\d{1,2})\s*(рок|рік|міс)", g("гаранті").lower())
        if m:
            r["w"] = int(m.group(1)) * (1 if m.group(2).startswith("міс") else 12)
        c = g("країн", "виробни").lower()
        for k, v in COUNTRIES:
            if k in c:
                r["c"] = v
        if r.get("l") and r.get("h"):
            return r
    m = re.search(r"навантаж\w*[^.;]{0,40}?(?:до|max|макс\w*)\s*(\d{2,3})\s*кг", low) or \
        re.search(r"(?:до|max)\s*(\d{2,3})\s*кг\s*(?:на\s*(?:одне|спальне|1)\s*(?:спальне\s*)?місце)", low)
    if m:
        r["l"] = int(m.group(1))
    m = re.search(r"висот\w*\s*(?:—|-|:)?\s*(?:близько\s*)?(\d{1,2}(?:[.,]\d)?)\s*см", low)
    if m:
        r["h"] = float(m.group(1).replace(",", "."))
        r["h"] = int(r["h"]) if r["h"] == int(r["h"]) else r["h"]
    m = re.search(r"жорстк\w*\s*(?:—|-|:)?\s*(нижче середн|вище середн|м.як|середн|висок|жорстк)", low)
    if m:
        w = m.group(1)
        r["f"] = "soft" if ("м" in w[:1] or "нижче" in w) else ("firm" if ("вище" in w or "висок" in w or "жорстк" in w) else "medium")
    mats = []
    for k, v in MATS:
        if k in low and v not in mats:
            mats.append(v)
    if mats:
        r["mat"] = mats
    if "pocket" in low or "незалежн" in low or "кишен" in low:
        m = re.search(r"(\d{3,4})\s*(?:пружин|spring)", low)
        r["pk"] = "Незалежні пружини" + (" (" + m.group(1) + " шт. на м²)" if m and "м" in low[m.end():m.end() + 20] else "")
    elif "bonnel" in low or "боннель" in low or "залежн" in low:
        r["pk"] = "Залежні пружини (Bonnel)"
    ft = []   # у вільному тексті опису «особливості» часто загальні — беремо лише зонування з цифрою
    if re.search(r"\d\s*(?:-|–)?\s*зон", low):
        ft.append("zones")
    if ft:
        r["ft"] = ft
    m = re.search(r"гаранті\w*\s*(?:—|-|:)?\s*(?:до\s*)?(\d{1,2})\s*(рок|рік|років|міс)", low)
    if m:
        r["w"] = int(m.group(1)) * (1 if m.group(2).startswith("міс") else 12)
    m = re.search(r"(?:виготовл|вироб\w*|зроблен\w*)[^.]{0,40}?\bв\s+(італ|іспан|україн|польщ|німеч)", low)
    if m:
        r["c"] = dict(COUNTRIES)[m.group(1)]
    return r


def main(cmp_path, dst):
    d = json.load(open(cmp_path, encoding="utf-8"))
    try:
        out = json.load(open(dst, encoding="utf-8"))
    except Exception:
        out = {}
    for k, m in d["m"].items():
        sizes = list(m.get("s", {}).values())
        url = next((s[5] for s in sizes if len(s) > 5 and s[5]), None)
        if not url:
            continue
        try:
            r = parse(text_of(url))
            if getattr(text_of, "img", ""):
                r["img"] = text_of.img
        except Exception as e:
            print("skip", k, e)
            continue
        out[k] = r
        print(k, r)
        time.sleep(1.2)
    json.dump(out, open(dst, "w", encoding="utf-8"), ensure_ascii=False, indent=0)


if __name__ == "__main__":
    main(*sys.argv[1:3])
