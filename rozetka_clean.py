"""
Доводить готовий фід Rozetka до вимог модерації (зауваження Rozetka від 22.12.2026, звернення 2526314):
 1. Опис без реклами: прибираємо речення/абзаци про магазин, сайт, доставку, оплату, гарантію,
    відгуки, заклики «купуйте/замовляйте», посилання, телефони, емодзі, пропозиції інших товарів.
 2. Більше характеристик: рядки «Назва: значення» з опису переносимо в <param>;
    розмір «160×200» розкладаємо на ширину/довжину; для меблів DoctorDeco — колір і матеріал оббивки з назви/опису.
 3. Назва: Тип товару + Виробник (vendor) + Модель + Розмір + Колір, без розділових знаків;
    якщо бренду немає в назві — додаємо; якщо немає типу — беремо з категорії.
    Неунікальні назви доповнюємо артикулом.
Запуск: python3 rozetka_clean.py in.xml out.xml
"""
import collections
import html
import re
import sys
import xml.etree.ElementTree as ET

# ---------- опис ----------
STOP = re.compile(
    r"doctor\s*son|doctor\s*deco|doctorson|doctordeco|інтернет[- ]магазин|магазин\w*|на\s+сайт\w*|сайт\w*"
    r"|доставк\w*|оплат\w*|гаранті\w*|відгук\w*|консультант\w*|менеджер\w*"
    r"|замовля\w*|замовте|купуйте|купити|купіть|придбати|придбайте|оформ\w+\s+замовлен\w*"
    r"|\\bціна\\b|\\bціну\\b|\\bціни\\b|\\bцінами\\b|\\bгрн\\b|знижк\w*|акці[яїю]\w*|подарун\w*|безкоштовн\w*"
    r"|телефон\w*|\+?38\s?\(?0\d\d|https?://|www\.|@"
    r"|чому\s+(саме|варто)|ідеально\s+поєдну\w*|поєднується\s+з|в\s+комплекті\s+з\s+подушк"
    r"|фото\W|відео\w*|понад\s+\d+\s+\w*\s*(клієнт|покуп|позитив)",
    re.I)
EMOJI = re.compile(
    "[\U0001F000-\U0001FAFF\U00002600-\U000027BF\U00002B00-\U00002BFF\U0001F900-\U0001F9FF"
    "\u2190-\u21FF\u25A0-\u25FF\u2700-\u27BF\uFE0F\u200D\u2022\u2705\u2714\u2716\u274C\u2B50]")
BLOCK_SPLIT = re.compile(r"(?i)(</p>|<br\s*/?>|</li>|</h\d>|</div>|\n)")


def clean_text(t):
    t = EMOJI.sub("", t)
    return re.sub(r"[ \t]{2,}", " ", t).strip()


def sentences_ok(text):
    """Прибирає з абзацу речення зі стоп-словами; повертає те, що лишилось."""
    parts = re.split(r"(?<=[.!?])\s+", text)
    keep = [s for s in parts if not STOP.search(s)]
    return " ".join(keep).strip()


def clean_description(desc):
    """Повертає (очищений HTML, список (ключ, значення) з рядків «Ключ: значення»)."""
    if not desc:
        return desc, []
    pairs = []
    out = []
    for chunk in BLOCK_SPLIT.split(desc):
        if BLOCK_SPLIT.fullmatch(chunk or ""):
            continue
        txt = html.unescape(re.sub(r"<[^>]+>", " ", chunk))
        txt = clean_text(re.sub(r"\s+", " ", txt))
        if not txt:
            continue
        m = re.match(r"^[-–—•*\s]*([А-ЯЇІЄҐA-Z][^:]{2,40}):\s*(.{1,120})$", txt)
        if m and not STOP.search(txt):
            pairs.append((m.group(1).strip(), m.group(2).strip().rstrip(".;")))
        kept = sentences_ok(txt)
        if len(kept) < 3:
            continue
        out.append("<p>" + html.escape(kept, quote=False) + "</p>")
    return "".join(out), pairs


# ---------- назва ----------
CAT_TYPE = [  # (слово в назві категорії / батьківської категорії, тип товару в назві)
    ("Безпружинні матраци", "Безпружинний матрац"), ("Пружинні матраци", "Пружинний матрац"),
    ("Подушки", "Подушка"), ("Наматрацники", "Наматрацник"), ("Топери", "Топер"), ("Ковдри", "Ковдра"),
    ("Стільці", "Стілець"), ("Обідні столи", "Обідній стіл"), ("Журнальні столики", "Журнальний столик"),
    ("Крісла", "Крісло"), ("Банкетки", "Банкетка"), ("Пуфи", "Пуф"), ("Годинники", "Годинник настінний"),
    ("Килими", "Килим"), ("Вішалки", "Вішалка"), ("Дзеркала", "Дзеркало"), ("Люстри", "Підвісний світильник"),
    ("Бра", "Бра"), ("Тумбочка", "Тумба приліжкова"), ("Картини", "Картина"), ("Декор", "Статуетка"),
    ("Торшери", "Торшер"), ("Настільні", "Настільна лампа"), ("Комоди", "Комод"), ("Консолі", "Консоль"),
    ("Стелажі", "Стелаж"), ("Ліжка", "Ліжко"), ("Дивани", "Диван"), ("Вази", "Ваза"),
]
PUNCT = re.compile(r"(?<!\d)[,.]|[,.](?!\d)|[;:!?«»\"“”„()\[\]{}]")


def is_type_word(w):
    """Слово типу товару: кирилиця, не капсом (CAPS — це зазвичай модель)."""
    return bool(re.fullmatch(r"[А-ЯЇІЄҐа-яїієґ'’-]+", w)) and not (len(w) > 1 and w.isupper())


def norm_vendor(v):
    return (v or "").replace("’", "'").strip()


def build_name(name, vendor, cat_names):
    n = html.unescape(name or "").replace("’", "'")
    n = re.sub(r"\bМатарц\s+", "", n)                     # опечатка в назвах Karibian
    n = re.sub(r"(\d{2,3})\s*[/xх×*]\s*(\d{2,3})", r"\1×\2", n)  # 170/240, 140 х 200 -> 170×240
    n = re.sub(r"\s+[-–—]\s+", " ", n)                    # тире між словами
    n = PUNCT.sub(" ", n)
    n = re.sub(r"\s+", " ", n).strip()
    words = n.split(" ")
    v = norm_vendor(vendor)
    if v and v.lower() not in n.lower():
        i = 0
        while i < len(words) and is_type_word(words[i]):
            i += 1
        if i == 0:  # у назві немає типу — беремо з категорії
            t = next((tp for key, tp in CAT_TYPE if any(key.lower() in c.lower() for c in cat_names)), "")
            words = ([t] if t else []) + [v] + words
        else:
            words = words[:i] + [v] + words[i:]
        n = " ".join(words)
    elif v:
        # бренд у назві є, але може бути в іншому написанні — приводимо до vendor
        n = re.sub(re.escape(v), v, n, flags=re.I)
        if not is_type_word(words[0]):  # назва починається з бренду/моделі — додаємо тип з категорії
            t = next((tp for key, tp in CAT_TYPE if any(key.lower() in c.lower() for c in cat_names)), "")
            if t:
                n = t + " " + n
    if re.search(r"\d+×\d+$", n):
        n += " см"
    return n[0].upper() + n[1:] if n else n


# ---------- параметри ----------
def add_param(o, name, value, unit=None):
    if not value:
        return
    nl = name.lower()
    for p in o.findall("param"):
        pl = (p.get("name") or "").lower()
        if pl == nl or pl.startswith(nl) or nl.startswith(pl):
            return
    p = ET.SubElement(o, "param", name=name)
    if unit:
        p.set("unit", unit)
    p.text = value


# назви рядків «Ключ: значення» з опису -> назва характеристики на Rozetka
PARAM_MAP = {
    "висота": "Висота", "висота матраца": "Висота", "жорсткість": "Жорсткість",
    "максимальне навантаження": "Максимальне навантаження на спальне місце",
    "навантаження": "Максимальне навантаження на спальне місце",
    "країна-виробник": "Країна-виробник", "країна виробництва": "Країна-виробник", "країна": "Країна-виробник",
    "чохол": "Матеріал чохла", "тканина чохла": "Матеріал чохла", "тканина": "Матеріал чохла",
    "пружинний блок": "Тип пружинного блоку", "пружинна система": "Тип пружинного блоку",
    "наповнення": "Наповнювач", "наповнювач": "Наповнювач", "набивка": "Наповнювач",
    "склад": "Склад", "склад тканини": "Склад", "зони комфорту": "Кількість зон",
    "тип матраца": "Тип", "тип": "Тип", "прошивка": "Прошивка",
}

BLOCK_VENDORS = {"moyha"}

PICS_BASE = "https://ikurilo-arch.github.io/doctorson-feeds/img/"
KARIBIAN_PROTECTOR_PICS = ["karibian-protector/1_bed.jpg", "karibian-protector/2_hand.jpg", "karibian-protector/3_fabric.jpg",
                           "karibian-protector/4_pack.jpg", "karibian-protector/5_boxes.jpg"]

UPHOLSTERY = [("екошкір", "Екошкіра"), ("велюр", "Велюр"), ("букле", "Букле"), ("рогожк", "Рогожка"),
              ("шкір", "Шкіра"), ("тканин", "Тканина")]


# DoctorDeco: сайт кладе всі обідні столи в «Круглі» — визначаємо реальний тип з назви/опису
CAT_IDS = {"oval": "100052", "round": "100053", "square": "100121", "rect": "100050", "ext": "100051",
           "garden": "100012", "console": "100119", "armchair": "100010", "table": "100007"}


def table_kind(name, low):
    n = (name or "").lower()
    if "консоль" in n:
        return "console", None, None
    if re.search(r"outdoor|садов|для саду|погодних умов|уф-|алюміні|із пластику|з пластику", low):
        return "garden", None, None
    ext = bool(re.search(r"розкладн|розсувн|трансформер|розкладк|розклада|розклас|розсун|регульован\w* довжин|додатков\w* панел|вставк\w* (з )?мдф", low))
    if "oval" in n or re.search(r"(?<!з)оваль", low):
        shape = "oval"
    elif re.search(r"(?<!за)кругл(а|ий|у|ої|ого)\b", n + " " + low):
        shape = "round"
    elif "квадрат" in low:
        shape = "square"
    elif "прямокутн" in low:
        shape = "rect"
    else:
        shape = None
    return (shape or ("ext" if ext else "table")), shape, ext


SHAPE_UA = {"oval": "Овальна", "round": "Кругла", "square": "Квадратна", "rect": "Прямокутна"}


# окремі товари, які не продаємо на Rozetka (Ігор 23.12.2026: подушка Karibian TRAVEL MINI MEMORY — «аномальна ціна»)
BLOCK_IDS = {"2851"}


def build(src, dst):
    tree = ET.parse(src)
    root = tree.getroot()
    cats = {c.get("id"): c for c in root.iter("category")}

    def cat_chain(cid):
        out = []
        while cid and cid in cats and len(out) < 5:
            out.append(cats[cid].text or "")
            cid = cats[cid].get("parentId")
        return out

    stats = collections.Counter()
    # бренди, яких немає в продажу (рішення Ігоря 22.12.2026: MOYHA не продаємо)
    for parent in root.iter("offers"):
        for o in list(parent):
            if o.get("id") in BLOCK_IDS or norm_vendor(o.findtext("vendor")).lower() in BLOCK_VENDORS:
                parent.remove(o)
                stats["blocked_vendor"] += 1
    offers = list(root.iter("offer"))
    for o in offers:
        v = o.find("vendor")
        if v is not None:
            v.text = norm_vendor(v.text)
        d = o.find("description")
        pairs = []
        if d is not None and d.text:
            new, pairs = clean_description(d.text)
            if new != d.text:
                stats["descr_changed"] += 1
            d.text = new
        for k, val in pairs:
            key = PARAM_MAP.get(k.lower())
            if not key or len(val) > 60:
                continue
            if key in ("Висота", "Максимальне навантаження на спальне місце"):
                m = re.search(r"\d+", val)
                if not m:
                    continue
                add_param(o, key, m.group(0), "см" if key == "Висота" else "кг")
            else:
                add_param(o, key, val[0].upper() + val[1:])
                stats["params_from_descr"] += 1
        for p in o.findall("param"):  # російськомовний службовий параметр сайту
            if (p.get("name") or "") in ("Ценовая категория",):
                o.remove(p)
        # розмір -> ширина/довжина
        for p in o.findall("param"):
            if "розмір" in (p.get("name") or "").lower():
                m = re.search(r"(\d{2,3})\s*[x×х*/]\s*(\d{2,3})", p.text or "")
                if m:
                    add_param(o, "Ширина", m.group(1), "см")
                    add_param(o, "Довжина", m.group(2), "см")
        nm = o.find("name")
        chain = cat_chain(o.findtext("categoryId"))
        # меблі DoctorDeco без характеристик: колір з кінця назви, матеріал оббивки з опису
        if o.get("id", "").startswith("D"):
            text = (d.text if d is not None else "") or ""
            low = text.lower()
            if any(k in " ".join(chain) for k in ("Стільці", "Крісла", "Банкетки", "Пуфи")):
                mat = next((m for key, m in UPHOLSTERY if key in low), None)
                add_param(o, "Матеріал оббивки", mat)
                if "металев" in low:
                    add_param(o, "Матеріал ніжок", "Метал")
                elif "дерев" in low and "ніж" in low:
                    add_param(o, "Матеріал ніжок", "Дерево")
            ch = " ".join(chain)
            if "Обідні столи" in ch:
                kind, shape, ext = table_kind(nm.text if nm is not None else "", low)
                if kind:
                    o.find("categoryId").text = CAT_IDS[kind]
                    stats["table_" + kind] += 1
                else:
                    stats["table_unknown"] += 1
                if shape:
                    add_param(o, "Форма стільниці", SHAPE_UA[shape])
                if kind not in ("garden", "console"):
                    add_param(o, "Розкладний", "Так" if ext else "Ні")
                chain = cat_chain(o.findtext("categoryId"))
            elif "Без підлокітників" in ch and re.search(r"(?i)крісло", nm.text or ""):
                o.find("categoryId").text = CAT_IDS["armchair"]
                stats["armchair_moved"] += 1
                chain = cat_chain(o.findtext("categoryId"))
            last = (nm.text or "").split()[-1] if nm is not None and nm.text else ""
            if re.fullmatch(r"[а-яїієґ'-]+", last) and len(last) > 3:
                add_param(o, "Колір", last)
        if nm is not None and re.search(r"(?i)захисні наматрацники", nm.text or ""):
            # модератор Rozetka: потрібні фото, де добре видно товар (фото імпортера ohra.ua, GK000062)
            for p in o.findall("picture"):
                o.remove(p)
            pos = list(o).index(o.find("categoryId")) + 1 if o.find("categoryId") is not None else 0
            for i, f in enumerate(KARIBIAN_PROTECTOR_PICS):
                el = ET.Element("picture"); el.text = PICS_BASE + f
                o.insert(pos + i, el)
        if nm is not None and re.search(r"(?i)підматрацник", nm.text or "") and "lordflex" in (o.findtext("vendor") or "").lower():
            for p in [p for p in o.findall("param") if (p.get("name") or "").lower().startswith("колір")]:
                o.remove(p)
            add_param(o, "Колір", "Айворі")  # модератор Rozetka: на фото колір айворі
        if nm is not None:
            new = build_name(nm.text, o.findtext("vendor"), chain)
            if new != nm.text:
                stats["name_changed"] += 1
            nm.text = new
    # унікальність назв: дублікати доповнюємо артикулом
    by = collections.defaultdict(list)
    for o in offers:
        by[o.findtext("name")].append(o)
    for name, group in by.items():
        if len(group) > 1:
            for o in group:
                art = o.findtext("vendor_code") or o.findtext("vendorCode") or o.findtext("article") or o.get("id")
                o.find("name").text = f"{name} {art}"
                stats["dup_fixed"] += 1
    ET.indent(tree)
    body = ET.tostring(root, encoding="unicode")
    with open(dst, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n' + body)
    return dict(stats)


if __name__ == "__main__":
    print(build(sys.argv[1], sys.argv[2]))
