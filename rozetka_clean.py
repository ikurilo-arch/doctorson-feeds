"""
Доводить готовий фід Rozetka до вимог модерації (зауваження Rozetka від 22.12.2026, звернення 2526314):
 1. Опис без реклами: прибираємо речення/абзаци про магазин, сайт, доставку, оплату, гарантію,
    відгуки, заклики «купуйте/замовляйте», посилання, телефони, емодзі, пропозиції інших товарів.
 2. Більше характеристик: рядки «Назва: значення» з опису переносимо в <param>;
    розмір «160×200» розкладаємо на ширину/довжину; для меблів DoctorDeco — колір і матеріал оббивки з назви/опису.
 3. Назва: Тип товару + Виробник (vendor) + Модель + Розмір + Колір, без розділових знаків;
    якщо бренду немає в назві — додаємо; якщо немає типу — беремо з категорії.
    Неунікальні назви доповнюємо артикулом.
 4. Зауваження 23.12.2026: характеристики DoctorDeco зі сторінок сайту (deco_enrich.py → docs/deco/enrich.json),
    лише фото на білому фоні (без інтер'єрів з іншими кольорами), не більше 15 фото;
    матраци/ковдри doctorson без характеристик — тип, розмір, висота, жорсткість з назви та опису.
Запуск: python3 rozetka_clean.py in.xml out.xml [docs/deco/enrich.json]
"""
from build_deco import clean_dims
import collections
import html
import json
import os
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
    # світло DoctorDeco (Rozetka 24.12.2026: «Ideal Lux Up ap1» — немає типу товару); вужчі ключі — першими
    ("Стовпчики", "Вуличний світильник стовпчик"), ("Прожектор", "Прожектор вуличний"),
    ("Вбудоване світло", "Вуличний вбудований світильник"), ("Вуличні світильники", "Вуличний світильник"),
    ("Врізні", "Точковий світильник врізний"), ("Накладні", "Точковий світильник накладний"),
    ("Точечні ліхтарики", "Точковий світильник"), ("Магнітних систем", "Магнітний трековий світильник"),
    ("Трекова система", "Трековий світильник"), ("Світильник стельовий", "Стельовий світильник"),
    ("Підсвічування картин", "Світильник для підсвічування картин"), ("Горщики", "Кашпо"),
    ("Декоративні квіти", "Штучні квіти"),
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


DIM_NAMES = {"ширина", "глибина", "висота", "діаметр", "довжина"}


def enrich_params(o, chars):
    """Характеристики зі сторінки DoctorDeco (deco_enrich.py). Світильники на сайті мають розміри
    в мм з підписом «cm» (висота 2400 cm) — значення понад 300 вважаємо міліметрами."""
    for name, val in chars:
        m = re.fullmatch(r"([\d.,]+)\s*(cm|kg|см|кг|mm|мм)", val)
        if m:
            num = float(m.group(1).replace(",", "."))
            if m.group(2) in ("mm", "мм"):
                add_param(o, name, f"{num / 10:g}", "см")
            elif m.group(2) in ("cm", "см"):
                if name.lower() in DIM_NAMES and num > 300:
                    num /= 10
                add_param(o, name, f"{num:g}", "см")
            else:
                add_param(o, name, f"{num:g}", "кг")
        elif len(val) <= 60:
            add_param(o, name, val[0].upper() + val[1:])


def filter_pictures(o, scores):
    """Rozetka: одна картка — один товар, без фото інших кольорів поруч і без інтер'єрів з кількома
    моделями. Лишаємо фото на білому фоні; якщо таких немає — тільки головне фото. Не більше 15."""
    pics = o.findall("picture")
    if not pics:
        return
    keep = [p for p in pics if scores.get((p.text or "").rsplit("/", 1)[-1], 0) >= 0.85]
    known = all((p.text or "").rsplit("/", 1)[-1] in scores for p in pics)
    if not keep:
        keep = pics[:1] if known else pics
    for p in pics:
        if p not in keep[:15]:
            o.remove(p)


def name_params(o, name, text):
    """doctorson: матраци/ковдри без характеристик у фіді сайту — беремо з назви та опису."""
    m = re.match(r"(Безпружинний|Пружинний) матрац", name)
    if m:
        add_param(o, "Тип матраца", m.group(1))
    sz = re.search(r"(\d{2,3})\s*[×x]\s*(\d{2,3})", name)
    if sz and re.search(r"(?i)матрац|ковдр|подушк|наматрацник|топер", name):
        a, b = sz.groups()
        add_param(o, "Розмір матраца" if "матрац" in name.lower() else "Розмір", f"{a} x {b}")
        add_param(o, "Ширина", a, "см")
        add_param(o, "Довжина", b, "см")
    low = text.lower()
    h = re.search(r"висот\w*\s*(?:—|-|:)?\s*(\d{1,2})\s*см", low)
    if h and "матрац" in name.lower():
        add_param(o, "Висота", h.group(1), "см")
    j = re.search(r"жорсткість\s*(?:—|-|:)\s*([а-яїієґ' ]{3,25}?)(?:[,.;]|$)", low)
    if j and "матрац" in name.lower():
        add_param(o, "Жорсткість матраца", j.group(1).strip())
    z = re.search(r"(\d{1,2})\s*зон", low)
    if z and "матрац" in name.lower():
        add_param(o, "Кількість зон", z.group(1))
    n = re.search(r"навантаження до (\d{2,3})\s*кг", low)
    if n:
        add_param(o, "Максимальне навантаження на спальне місце", n.group(1), "кг")
    for key, val in (("гусяч", "Гусячий пух"), ("качин", "Качиний пух")):
        if key in low and "ковдр" in name.lower():
            add_param(o, "Наповнювач", val)
            break


# ---------- матраци doctorson: характеристики для фільтрів Rozetka (звернення 2533605, 24.12.2026) ----------
# Джерело — база квізу (docs/np/quiz_base.json): тип, жорсткість, висота, навантаження, матеріали, особливості.
QUIZ_BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "docs", "np", "quiz_base.json")
FIRM_UA = {"soft": "М'яка", "medium": "Середня", "firm": "Жорстка"}
FIRM_NORM = {"середня": "Середня", "жорсткий": "Жорстка", "жорстка": "Жорстка", "м'який": "М'яка", "м'яка": "М'яка",
             "вище середньої": "Вище середньої", "нижче середньої": "Нижче середньої"}
FILL_UA = {"memory": "Піна з ефектом пам'яті (Memory Foam)", "latex": "Натуральний латекс", "horsehair": "Кінський волос",
           "coconut": "Кокосова койра", "wool": "Вовна", "foam": "Пінополіуретан"}
WARRANTY = {"emm": 12, "ЕММ".lower(): 12, "сонлайн": 12, "fdm": 24, "silence": 24, "karibian descanso": 36,
            "lordflex's": 120}
COUNTRY = {"lordflex's": "Італія", "dorelan": "Італія"}


def mattress_params(o, q):
    """Доповнює картку матраца з бази квізу; нічого не перезаписує."""
    name = (o.findtext("name") or "").lower()
    if "матрац" not in name or "наматрацник" in name or "підматрацник" in name:
        return
    # прибираємо сміттєві значення, які модератор не прийме
    for p in o.findall("param"):
        pn, pv = p.get("name") or "", (p.text or "").strip()
        if pn == "Сертифікати якості" or (pn == "Кількість зон" and not re.fullmatch(r"\d{1,2}( зон)?", pv)):
            o.remove(p)
        elif pn == "Кількість зон":
            p.text = re.sub(r"\D", "", pv)
        elif pn == "Жорсткість матраца":
            p.text = FIRM_NORM.get(pv.split("|")[0].lower(), pv[:1].upper() + pv[1:])
    v = (o.findtext("vendor") or "").lower()
    if q:
        add_param(o, "Тип матраца", "Пружинний" if q.get("type") == "spring" else "Безпружинний")
        if q.get("firmness"):
            add_param(o, "Жорсткість матраца", FIRM_UA.get(q["firmness"][0]))
        if q.get("height"):
            add_param(o, "Висота матраца", str(q["height"]), "см")
        if q.get("load"):
            add_param(o, "Максимальне навантаження на спальне місце", str(q["load"]), "кг")
        f = q.get("features") or []
        if q.get("type") == "spring":
            add_param(o, "Тип пружинного блоку", "Незалежний пружинний блок (Pocket Spring)" if "independent" in f
                      else ("Залежний пружинний блок (Bonnell)" if "bonnell" in f else None))
        fills = [FILL_UA[k] for k in ("memory", "latex", "horsehair", "coconut", "wool", "foam") if k in f]
        if fills and not any((p.get("name") or "") == "Наповнювач" for p in o.findall("param")):
            for x in fills:  # кілька значень — кожне окремим param (мультифільтр Rozetka)
                ET.SubElement(o, "param", name="Наповнювач").text = x
        if "zones" in f:
            add_param(o, "Кількість зон", "7")
        feats = [("removable", "Знімний чохол"), ("two_sided", "Двосторонній"), ("ventilation", "Вентиляція"),
                 ("zones", "Зональний")]
        if not any((p.get("name") or "") == "Особливості" for p in o.findall("param")):
            for k, lab in feats:
                if k in f:
                    ET.SubElement(o, "param", name="Особливості").text = lab
    add_param(o, "Призначення", "Для дорослих")
    w = WARRANTY.get(v)
    if w:
        add_param(o, "Гарантія", f"{w} місяців")
    add_param(o, "Країна-виробник", COUNTRY.get(v))


# ---------- колір: нормалізація + «Група кольорів» (фільтр Rozetka) ----------
COLOR_FIX = {"light grey": "світло-сірий", "black": "чорний", "anthracite": "антрацит", "blue": "синій",
             "капучіно": "капучино", "кава": "кавовий", "золото": "золотий", "срібло": "сріблястий",
             "бежеве": "бежевий", "коричневе": "коричневий", "чорне": "чорний", "біле": "білий", "пудрове": "пудровий",
             "бірюза": "бірюзовий", "смарагд": "смарагдовий", "оранж": "помаранчевий", "бордо": "бордовий",
             "гірчиця": "гірчичний", "коричневый|сірий": "коричневий"}
COLOR_BAD = {"підлокітниками", "матовий", "комбінований"}
COLOR_GROUP = {
    "Білий": "білий молочний кістка крем", "Чорний": "чорний", "Сірий": "сірий світло-сірий темно-сірий графіт антрацит попелястий",
    "Бежевий": "бежевий мокко капучино латте пудра пудровий мигдальний натуральний", "Коричневий": "коричневий кавовий какао горіх венге теракот",
    "Синій": "синій", "Блакитний": "блакитний", "Бірюзовий": "бірюзовий", "Зелений": "зелений оливковий смарагдовий",
    "Золотистий": "золотий античне золото латунь антикварна латунь", "Сріблястий": "сріблястий нікель хром алюміній титан",
    "Червоний": "червоний гранат", "Бордовий": "бордовий баклажан", "Рожевий": "рожевий фуксія", "Фіолетовий": "бузковий",
    "Помаранчевий": "помаранчевий", "Жовтий": "гірчичний", "Мідний": "мідь мідний кортен", "Прозорий": "прозорий",
    "Натуральне дерево": "дерево"}
COLOR_TO_GROUP = {}
for g, words in COLOR_GROUP.items():
    for w in ["античне золото", "антикварна латунь"] if "античне" in words else []:
        COLOR_TO_GROUP[w] = g
    for w in words.split():
        COLOR_TO_GROUP.setdefault(w, g)


def color_params(o):
    for p in o.findall("param"):
        if (p.get("name") or "") != "Колір":
            continue
        v = (p.text or "").strip().lower()
        if v in COLOR_BAD:
            o.remove(p)
            continue
        v = COLOR_FIX.get(v, v)
        p.text = v
        add_param(o, "Група кольорів", COLOR_TO_GROUP.get(v))


# EGLO декор приходить з німецькими назвами («KERZENHALTER Ø70X100 MAROMANDIA») і весь лежить у «Декор»,
# тож фід підписував усе «Статуетка» (навіть фоторамки й свічки). Тип і категорію Rozetka беремо з німецького слова.
EGLO_DECOR = [  # (початок слова, тип у назві, ключ категорії)
    ("BILDERRAHMEN", "Фоторамка", "frames"), ("SCHALE", "Декоративна чаша", "bowls"),
    ("TEELICHTHALTER", "Підсвічник для чайних свічок", "candleholders"), ("KERZENHALTER", "Свічник", "candleholders"),
    ("KERZENSTÄNDER", "Свічник", "candleholders"), ("DEKO M.T-LICHTHALTER", "Підсвічник для чайних свічок", "candleholders"),
    ("3X WINDLICHT", "Набір свічників", "candleholders"), ("WINDLICHT", "Свічник", "candleholders"),
    ("LATERNE", "Декоративний ліхтар", "candleholders"), ("LED-KERZE", "Світлодіодна свічка", "candles"),
    ("KERZE", "Свічка", "candles"), ("DEKO-KRUG", "Декоративний глечик", "vases"),
    ("FILZTASCHE", "Повстяний кошик для зберігання", "baskets"), ("VASE", "Ваза", "vases"), ("DEKO-VASE", "Ваза", "vases"),
]
EGLO_CATS = {"frames": ("100901", "Фоторамки"), "bowls": ("100902", "Декоративні чаші"),
             "candleholders": ("100903", "Свічники"), "candles": ("100904", "Свічки"),
             "figures": ("100905", "Статуетки та фігурки"), "baskets": ("100906", "Кошики для зберігання"),
             "vases": ("100045", None)}
EGLO_COLORS = {"SCHWARZ": "чорний", "SW": "чорний", "WEISS": "білий", "GOLD": "золотий", "ANTIKGOLD": "античне золото",
               "SILBER": "сріблястий", "NATUR": "натуральний", "BEIGE": "бежевий", "BRAUN": "коричневий",
               "NICKEL": "нікель", "ROT": "червоний", "ROSA": "рожевий", "TITAN": "титан", "HOLZ": "дерево",
               "GRAU": "сірий", "GRÜN": "зелений", "BLAU": "синій", "KUPFER": "мідь", "MESSING": "латунь"}


EGLO_DE = {"KRISTALL": "кришталь", "KLAR": "прозорий", "TRANSP": "прозорий", "TRANSPARENT": "прозорий",
           "CHROM": "хром", "NICKEL-MATT": "матовий нікель", "SATINIERT": "сатин", "OPAL": "опал",
           "BETON": "бетон", "ANTHRAZIT": "антрацит", "ROSTFARBEN": "іржавий", "GLAS": "скло", "ALU": "алюміній",
           "CHAMPAGNER": "шампань", "METALL": "метал"}
EGLO_SKIP = {"BILDERRAHMEN", "WANDUHR", "PFLANZE", "IM", "TOPF", "ORCHIDEE", "LED", "LED-DL", "DL", "HL", "WL", "TL", "SL", "DL"}


def eglo_name_ua(name):
    """Залишки німецьких слів у назвах EGLO (Rozetka 25.12.2026): «Тип EGLO Модель кольори N×цоколь розміри»."""
    m = re.match(r"(.*?\bEGLO)\s+(.*)$", name)
    if not m:
        return name
    head, rest = m.groups()
    up = rest.upper()
    toks = rest.split()
    model = toks[-1].title() if toks else ""
    if re.fullmatch(r"\d+", model) and len(toks) > 1:
        model = toks[-2].title() + " " + model
    if "/" in model or model.upper().replace("H-", "") in EGLO_COLORS:   # остання «модель» — це колір (штучні квіти)
        model = "орхідея" if "ORCHIDEE" in up else ""
    if re.search(r"\bTL/\d", up) and head.lower().startswith("статуетка"):
        head = "Настільна лампа EGLO"
    words = []
    for w in re.split(r"[\s/]+", up):
        w = w.strip(",.")
        c = EGLO_COLORS.get(w) or EGLO_DE.get(w) or EGLO_COLORS.get(w.replace("H-", ""))
        if c and c not in words:
            words.append(c)
    lamp = ""
    lm = re.search(r"\b(?:LED-)?[A-Z]{2}/(\d+)\s+(E27|E14|GU10|G9|GX53|E40)\b", up)
    if lm:
        lamp = f"{lm.group(1)}×{lm.group(2)}"
    elif re.search(r"\bLED\b|LED-", up):
        lamp = "LED"
    dims = ""
    dm = re.search(r"(\d{2,4})X(\d{2,4})", up)
    if dm:
        dims = f"{dm.group(1)}×{dm.group(2)} мм"
    else:
        d = re.search(r"Ø(\d{2,4})", up); h = re.search(r"\bH-(\d{2,4})", up)
        if d or h:
            dims = " ".join(x for x in ((f"Ø{d.group(1)}" if d else ""), (f"висота {h.group(1)}" if h else "")) if x) + " мм"
    return " ".join(x for x in (head, model, " ".join(words), lamp, dims) if x)


EGLO_DE_RE = re.compile(r"\b(BRAUN|KUPFER|SCHWARZ|WEISS|SILBER|NICKEL|MESSING|CHROM|GRAU|KLAR|HOLZ|NATUR|KRISTALL|"
                        r"BILDERRAHMEN|WANDUHR|PFLANZE|ORCHIDEE|TOPF|GRÜN|TRANSP|SATINIERT|ANTHRAZIT|BILD|SPIEGEL|HOCKER|ROSENBLÜTEN|"
                        r"ÜBERTOPF|METALL|BEISTELLTISCH|GRÖSSEN|WANDREGAL|CHAMPAGNER|LED-HL)\b")


def eglo_decor(o, root_cats, parent_id):
    """Повертає True, якщо товар оброблено: нова назва «Тип EGLO Модель колір розміри» і своя категорія."""
    nm = o.find("name")
    raw = re.sub(r"(?i)^(статуетка\s+)?eglo\s+", "", (nm.text or "").strip())
    up = raw.upper()
    hit = next((x for x in EGLO_DECOR if up.startswith(x[0])), None)
    tp, key = (hit[1], hit[2]) if hit else ("Статуетка", "figures")
    words = raw.split()
    model = words[-1].title() if words else ""
    colors = []
    for w in re.split(r"[\s/]+", up):
        c = EGLO_COLORS.get(w)
        if c and c not in colors:
            colors.append(c)
    dims = ""
    m = re.search(r"(\d{2,4})X(\d{2,4})(?:X(\d{2,4}))?", up)
    if m:
        dims = "×".join(g for g in m.groups() if g) + " мм"
    else:
        h = re.search(r"H-(\d{2,4})", up)
        d = re.search(r"Ø(\d{2,4})", up)
        if h or d:
            dims = " ".join(x for x in ((f"Ø{d.group(1)}" if d else ""), (f"висота {h.group(1)}" if h else "")) if x) + " мм"
    pcs = re.search(r"(\d+)\s*STK", up)
    extra = f"{pcs.group(1)} шт" if pcs else ("3 шт" if up.startswith("3X") else "")
    nm.text = " ".join(x for x in (tp, "EGLO", model, " ".join(colors), dims, extra) if x)
    cid, cname = EGLO_CATS[key]
    if cname and cid not in root_cats:
        el = ET.Element("category", id=cid, parentId=parent_id)
        el.text = cname
        root_cats[cid] = el
    o.find("categoryId").text = cid
    if colors:
        add_param(o, "Колір", colors[0])
    return True


def build(src, dst, enrich_path=None):
    enrich = {}
    if enrich_path and os.path.exists(enrich_path):
        enrich = json.load(open(enrich_path, encoding="utf-8"))
        # характеристики з офіційних сайтів брендів (tools/brand_chars.py) — лише ті, яких немає зі сторінки сайту
        bp = os.path.join(os.path.dirname(enrich_path), "brand_chars.json")
        if os.path.exists(bp):
            ch = enrich.setdefault("chars", {})
            for k, v in json.load(open(bp, encoding="utf-8")).items():
                have = {n for n, _ in ch.get(k, [])}
                ch[k] = list(ch.get(k, [])) + [x for x in v if x[0] not in have]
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
    # Rozetka 24.12.2026: «Відсутні фото у товарів» (Silence Vellure) — без фото товар не публікуємо
    for parent in root.iter("offers"):
        for o in list(parent):
            if not [p for p in o.findall("picture") if (p.text or "").strip()]:
                parent.remove(o)
                stats["no_photo_skipped"] += 1
    new_cats = {}
    quiz = {}
    if os.path.exists(QUIZ_BASE):
        quiz = {p["id"]: p for p in json.load(open(QUIZ_BASE, encoding="utf-8"))["products"]}
    offers = list(root.iter("offer"))
    for o in offers:
        if o.get("id", "").startswith("D") and o.findtext("categoryId") in ("100043", "100045") \
                and norm_vendor(o.findtext("vendor")).upper() == "EGLO":
            eglo_decor(o, new_cats, cats["100043"].get("parentId") or "100004")
            stats["eglo_decor"] += 1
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
        if o.get("id", "").startswith("D") and enrich:
            enrich_params(o, enrich.get("chars", {}).get(o.get("id")[1:], []))
            filter_pictures(o, enrich.get("pics", {}))
        elif nm is not None and not o.get("id", "").startswith("D"):
            name_params(o, nm.text or "", re.sub(r"<.*?>", " ", (d.text if d is not None else "") or ""))
            mattress_params(o, quiz.get(o.get("id")))
            if quiz.get(o.get("id")):
                stats["mattress_quiz"] += 1
        if o.get("id", "").startswith("D"):
            for p in o.findall("param"):
                pn = p.get("name") or ""
                if pn in ("3D модель",):
                    o.remove(p)
                    continue
                mm = re.fullmatch(r"([\d.,]+)\s*mm", (p.text or "").strip())
                if mm:  # «1600 mm» -> 160 см
                    p.text = f"{float(mm.group(1).replace(',', '.')) / 10:g}"
                    p.set("unit", "см")
            if nm is not None:
                pic = re.search(r"(?i)\b(\d{3,4})X(\d{3,4})\b", nm.text or "")
                if pic and re.match(r"Картина", nm.text or ""):  # EGLO BILD 325X425 — мм
                    add_param(o, "Ширина", f"{int(pic.group(1)) / 10:g}", "см")
                    add_param(o, "Висота", f"{int(pic.group(2)) / 10:g}", "см")
        for p in o.findall("picture"):  # мале фото (/small/) Rozetka показує порожнім — беремо велике
            if p.text and "/storage/market/small/" in p.text:
                p.text = p.text.replace("/storage/market/small/", "/storage/market/big/")
        for p in o.findall("picture")[15:]:  # Rozetka: не більше 15 фото
            o.remove(p)
        # меблі DoctorDeco без характеристик: колір з кінця назви, матеріал оббивки з опису
        if o.get("id", "").startswith("D"):
            text = (d.text if d is not None else "") or ""
            low = text.lower()
            if any(k in " ".join(chain) for k in ("Стільці", "Крісла", "Банкетки", "Пуфи")):
                mat = next((m for key, m in UPHOLSTERY if key in low), None)
                if not mat and norm_vendor(o.findtext("vendor")).lower() == "nicolas":
                    mat = "Тканина"  # Ігор 24.12.2026 (постачальник): крісла/банкетки Nicolas — поліестер
                    add_param(o, "Склад оббивки", "Поліестер")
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
            if re.fullmatch(r"[а-яїієґА-ЯЇІЄҐ'-]+", last) and len(last) > 3:
                add_param(o, "Колір", last.lower())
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
        if o.get("id", "").startswith("D"):
            color_params(o)
        if nm is not None:
            new = build_name(nm.text, o.findtext("vendor"), chain)
            if "EGLO" in new.upper() and EGLO_DE_RE.search(new.upper()):
                new = eglo_name_ua(new)
                stats["eglo_de_fixed"] += 1
            if new != nm.text:
                stats["name_changed"] += 1
            nm.text = new
    cat_parent = next(root.iter("categories"), None)
    if cat_parent is not None:
        for el in new_cats.values():
            cat_parent.append(el)
    # унікальність назв: дублікати доповнюємо артикулом
    by = collections.defaultdict(list)
    for o in offers:
        by[(o.findtext("name") or "").lower()].append(o)
    for name, group in by.items():
        if len(group) > 1:
            for o in group:
                art = o.findtext("vendor_code") or o.findtext("vendorCode") or o.findtext("article") or ""
                if not re.fullmatch(r"[A-Za-z0-9/._-]{3,}", art):  # «160 x 200» замість артикула — беремо id
                    art = o.get("id")
                o.find("name").text = f"{o.findtext('name')} {art}"
                stats["dup_fixed"] += 1
    # модерація Rozetka 29.12 (заявка 4955239), дані від Ігоря
    for o in offers:
        if o.get("id") == "3080":   # Silence Imperium: на фото значок «18 міс.», гарантія 24 міс. — фото без значків
            for pic in o.findall("picture"):
                if "silence-imperium" in (pic.text or ""):
                    pic.text = "https://ikurilo-arch.github.io/doctorson-feeds/img/silence-imperium-3080.jpg"
        if o.get("id") == "2918":   # топер BRN Gel Memory: висота 7 см (на сайті помилково 5)
            for p in [p for p in o.findall("param") if (p.get("name") or "").startswith("Висота")]:
                o.remove(p)
            add_param(o, "Висота матраца", "7")
    # модерація 29.12: «розмір у назві та характеристиках різний» → розмір у назві з характеристик (см)
    for o in offers:
        nm = o.find("name")
        if nm is None or not nm.text or not o.get("id", "").startswith("D"):
            continue
        fixed = clean_dims(nm.text, [(p.get("name"), p.text) for p in o.findall("param") if p.text])
        if fixed != nm.text:
            for tag in ("description", "description_ua"):
                d = o.find(tag)
                if d is not None and d.text:
                    d.text = d.text.replace(nm.text, fixed)
            nm.text = fixed
            stats["dims_fixed"] += 1
    # Rozetka чекає українські назву й опис у <name_ua>/<description_ua> (без них у кабінеті «Опис (укр): немає даних»)
    for o in offers:
        if not (o.findtext("description") or "").strip():   # опису немає (переважно DoctorDeco) — складаємо з характеристик
            ps = [(p.get("name"), (p.text or "").strip()) for p in o.findall("param") if (p.text or "").strip()]
            li = "".join(f"<li>{html.escape(k)}: {html.escape(v)}</li>" for k, v in ps[:15])
            vend = o.findtext("vendor") or ""
            d = o.find("description")
            if d is None:
                d = ET.SubElement(o, "description")
            d.text = (f"<p>{html.escape(o.findtext('name') or '')}" + (f" від {html.escape(vend)}" if vend else "") + ".</p>"
                      + (f"<ul>{li}</ul>" if li else "")
                      + "<p>Офіційний дилер усіх брендів на сайті. Доставка по Україні.</p>")
            stats["descr_generated"] += 1
        for src, ua in (("name", "name_ua"), ("description", "description_ua")):
            el = o.find(src)
            if src == "name" and el is not None and o.find(ua) is not None:
                o.find(ua).text = el.text   # назва могла змінитись (повторний прогін)
            if el is not None and el.text and o.find(ua) is None:
                new = ET.Element(ua); new.text = el.text
                o.insert(list(o).index(el) + 1, new)
                stats[ua + "_added"] += 1
    ET.indent(tree)
    body = ET.tostring(root, encoding="unicode")
    with open(dst, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n' + body)
    return dict(stats)


if __name__ == "__main__":
    print(build(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "docs/deco/enrich.json"))
