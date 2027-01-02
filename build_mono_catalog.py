"""Власний товарний каталог Monomarket із живого фіду сайту (monomarket_feed_uk.xml) з виправленнями.

Що виправляємо:
- габарити: у товарів, створених імпортом, сайт рахує їх у метрах (200 → 20000 см, або 2 → «2 x 2»);
  розмір беремо з назви товару у фіді Prom («… 160×200 см»), висоту нормалізуємо;
- назву/vendor_code: «… см 2 x 2 Doctorson» → «… 160 x 200 см Doctorson»;
- параметр «Розміри товару в упаковці» перераховуємо в см.
Запуск: python3 build_mono_catalog.py monomarket_feed_uk.xml prom_uk.xml out.xml
"""
import re
from mattress_load import load_for, PARAM
from emm_load import emm_load, emm_feat
import sys
import xml.etree.ElementTree as ET

SIZE_RE = re.compile(r"(\d{2,3})\s*[×xх]\s*(\d{2,3})")

# «Особливості» для Monomarket — лише підтверджене: ознаки з бази квізу (характеристики сайту) + явні слова в описі
FEAT = "Особливості"
FEAT_UA = [("removable", "Знімний чохол"), ("two_sided", "Двосторонній"), ("zones", "Зональний"), ("memory", "З ефектом пам'яті"), ("edge", "Зміцнені бортики"), ("roll", "Вакуумне пакування"), ("ortho", "Ортопедичний ефект")]
FEAT_RX = {"removable": r"знімн\w* чох|чохол\W+(?:легко )?зніма|чохол на блискавці",
           "two_sided": r"двосторон|зима[- /]літо|зимов\w* (?:і|та) літн",
           "zones": r"\d\s*зон|зональн",
           "memory": r"пам'ят|memor|меморі",
           "edge": r"євроборт|(?:посилен|зміцнен)\w* борт"}


# Підтвердив Ігор 30.12.2026: у цих моделей чохол НЕ знімний і вони НЕ двосторонні
FEAT_NO = {"sirius": {"removable", "two_sided"}, "elara": {"removable", "two_sided"}}


# --- Monomarket «Не завантажились» (скрин Ігоря 01.01.2027): жорсткість, наповнювач, тип — лише з опису самого товару ---
import html as _html
def _desc(o):
    return re.sub(r"\s+", " ", _html.unescape(re.sub(r"<[^>]+>", " ", o.findtext("description") or "")))

def firmness(d):
    """EMM: «Жорсткість: 4/4» (шкала 1–5) → м'який/середня/жорсткий; інші бренди — слова в описі."""
    m = re.search(r"Жорсткість:\s*([1-5](?:\s*/\s*[1-5])?)", d)
    if m:
        lab = {1: "м'який", 2: "м'який", 3: "середня", 4: "середня", 5: "жорсткий"}
        vals = []
        for x in re.findall(r"[1-5]", m.group(1)):
            v = lab[int(x)]
            if v not in vals: vals.append(v)
        return ", ".join(vals)
    low = d.lower()
    if re.search(r"(помірн|середн)\w* жорстк", low): return "середня"
    if re.search(r"(висок|підвищен)\w* жорстк|жорсткий матрац", low): return "жорсткий"
    if re.search(r"м['’]як\w* (?:модель|матрац)|низьк\w* жорстк", low): return "м'який"
    return None

FILL_RX = [(r"пам['’]ят|visco|memory", "Піна з пам'яттю форми"), (r"\bHR\b|високоеластичн", "Високоеластична піна HR"),
           (r"латекс", "Латекс"), (r"кокос", "Кокосова койра"), (r"ортопедичн\w* пін|пінополіуретан|\bППУ\b", "Ортопедична піна")]

def fillers(d):
    found = re.findall(r"Наповнювач(?: №\d)?:\s*([^:]+?)(?=\s+[А-ЯІЇЄA-Z][а-яіїєa-z’'№\d ]{2,40}:|$)", d)
    out = []
    for f in found:
        for x in f.split(","):
            x = x.strip(" .")
            if x and x not in out and len(x) < 60: out.append(x)
    if not out:
        for rx, lab in FILL_RX:
            if re.search(rx, d, re.I): out.append(lab)
    return out


def _norm(s):
    s = (s or "").lower().replace("’", "'")
    s = re.sub(r"\d{2,3}\s*[x×х]\s*\d{2,3}.*$", "", s)
    s = re.sub(r"(дитячий|пружинний|безпружинний|ортопедичний|матрац|наматрацник|топер|doctorson|silence|lordflex's|\bсм\b)", " ", s)
    return " ".join(s.split())


def emm_sizes(path):
    """Код картки EMM (EMM-2506491202001[-R]) → (ширина, довжина) см з таблиці відповідностей tools/emm_map.json («allur 1200x2000»)."""
    import json, os
    out = {}
    if os.path.exists(path):
        for name, code in json.load(open(path, encoding="utf-8"))["map"].items():
            m = re.search(r"(\d{3,4})\s*[xх×]\s*(\d{4})", name or "")
            if isinstance(code, str) and m:
                out[code.lower().replace("-r", "")] = (int(m.group(1)) // 10, int(m.group(2)) // 10)
    return out


def quiz_features(path):
    import json, os
    by_id, by_name = {}, {}
    if os.path.exists(path):
        for p in json.load(open(path, encoding="utf-8"))["products"]:
            f = set(p.get("features") or [])
            by_id[p["id"]] = f
            k = _norm(p["name"])
            if k and f:
                by_name.setdefault(k, set()).update(f)
    return by_id, by_name


def features_for(o, by_id, by_name):
    import html as _h
    f = set(by_id.get(o.findtext("id") or "") or [])
    if not f:
        nn = _norm((o.findtext("title") or "").replace(o.findtext("brand") or "", ""))
        for k, v in by_name.items():
            if nn and (k == nn or re.search(r"\b" + re.escape(k) + r"\b", nn)):
                f = set(v)
                break
    if "EMM" in (o.findtext("brand") or ""):
        f |= emm_feat(o.findtext("title"))  # характеристики з emm.ua
    d = re.sub(r"<[^>]+>", " ", _h.unescape(o.findtext("description") or "")).lower().replace("’", "'")
    for k, rx in FEAT_RX.items():
        if re.search(rx, d):
            f.add(k)
    t = (o.findtext("title") or "").lower()
    # значення зі списку Monomarket «Особливості», підтверджені назвою товару
    if re.search(r"скручен|\broll\b", t): f.add("roll")
    if "ортопедичн" in t: f.add("ortho")
    for m, no in FEAT_NO.items():
        if m in t:
            f -= no
    out = [lab for k, lab in FEAT_UA if k in f]
    if not out and ("wool" in f or re.search(r"вовна|вовн\w+ шар|шар\w* вовн", d)):
        out = ["З вовною"]  # Monomarket вимагає «Особливості»; вовна підтверджена характеристиками сайту (Sirius, Elara)
    return out



def write_xml(tree, path):
    """Як у фідах сайту: декларація з подвійними лапками (деякі майданчики не приймають одинарні)."""
    body = ET.tostring(tree.getroot(), encoding="unicode")
    with open(path, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n' + body)

def prom_sizes(path):
    out = {}
    for o in ET.parse(path).getroot().iter("offer"):
        m = SIZE_RE.search(o.findtext("name") or "")
        if m:
            out[o.get("id")] = (int(m.group(1)), int(m.group(2)))
    return out


def cm(v):
    """Значення габариту → см (сайт міг віддати в метрах або помножити на 100)."""
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    if x >= 1000:
        x /= 100
    elif 0 < x < 3:
        x *= 100
    return round(x, 1)


def set_text(o, tag, value):
    el = o.find(tag)
    if value is None:
        return
    if el is None:
        el = ET.SubElement(o, tag)
    el.text = f"{value:.1f}"


def fix_title(text, w, l):
    """Прибираємо зіпсований хвіст («см», «2 x 2», «см 120 x 200») і ставимо «W x L см» перед Doctorson."""
    if not text or not w:
        return text
    t = text.strip()
    brand_tail = t.endswith("Doctorson")
    if brand_tail:
        t = t[: -len("Doctorson")].rstrip()
    prev = None
    while prev != t:
        prev = t
        t = re.sub(r"(\s+см|\s+[\d.,]+\s*[xх×]\s*[\d.,]+)$", "", t).rstrip()
    t = f"{t} {w} x {l} см" + (" Doctorson" if brand_tail else "")
    return " ".join(t.split())


def build(live_path, prom_path, out_path):
    sizes = prom_sizes(prom_path)
    import os
    emm = emm_sizes(os.path.join(os.path.dirname(os.path.abspath(__file__)), "tools", "emm_map.json"))
    q_id, q_name = quiz_features(os.path.join(os.path.dirname(os.path.abspath(__file__)), "docs", "np", "quiz_base.json"))
    tree = ET.parse(live_path)
    fixed = 0
    for o in tree.getroot().iter("offer"):
        code = o.findtext("code")
        w, l = sizes.get(code, (None, None))
        h = cm(o.findtext("height"))
        if w is None:  # картки EMM: розміру немає в назві, беремо з коду у назві фото (emm-2506491202001.jpg)
            pic = " ".join(x.text or "" for x in o.iter("picture"))
            m = re.search(r"/(emm-\d{10,})", pic.lower())
            if m and m.group(1) in emm:
                w, l = emm[m.group(1)]
        if w is None:
            w, l = cm(o.findtext("width")), cm(o.findtext("length"))
            w = int(w) if w else None
            l = int(l) if l else None
        before = ET.tostring(o)
        set_text(o, "height", h)
        if w:
            set_text(o, "width", w)
            set_text(o, "length", l)
        for tag in ("title", "vendor_code"):
            el = o.find(tag)
            if el is not None and w and l:
                el.text = fix_title(el.text, w, l)
        for p in o.iter("param"):
            if p.get("name") == "Розміри товару в упаковці" and w and l:
                p.text = f"{l} x {w} x {int(h) if h else 0} cm"
        # Monomarket вимагає спальний розмір і навантаження для матраців
        tags = o.find("tags")
        names = {p.get("name") for p in o.iter("param")}
        catl = (o.findtext("category") or "").lower()
        is_matt = "матрац" in catl and "наматрац" not in catl
        is_top = "топер" in catl
        if tags is not None and (is_matt or is_top):
            d = _desc(o)
            fm = firmness(d)
            if fm and "Жорсткість матраца" not in names:
                ET.SubElement(tags, "param", name="Жорсткість матраца").text = fm
            if fm and "Вид жорсткості" not in names:
                ET.SubElement(tags, "param", name="Вид жорсткості").text = fm
            fl = fillers(d)
            if fl and "Матеріал наповнювача" not in names:
                ET.SubElement(tags, "param", name="Матеріал наповнювача").text = ", ".join(fl)
            if fl and "Вид наповнювача" not in names:
                ET.SubElement(tags, "param", name="Вид наповнювача").text = ", ".join(fl)
            if "Тип матраца" not in names:
                ET.SubElement(tags, "param", name="Тип матраца").text = "Пружинний" if ("пружинні" in catl and "безпружинні" not in catl) else "Безпружинний"
            if is_top and "Тип" not in names:
                ET.SubElement(tags, "param", name="Тип").text = "Топер"
            if is_top and "Спальний розмір" not in names and w and l:
                ET.SubElement(tags, "param", name="Спальний розмір").text = f"{w} x {l}"
            names = {p.get("name") for p in o.iter("param")}
        if tags is not None and is_matt:
            if "Розмір матраца" not in names and w and l:
                ET.SubElement(tags, "param", name="Розмір матраца").text = f"{w} x {l}"
            if "Спальний розмір" not in names and w and l:  # саме цю назву вимагає Monomarket (скрин Ігоря 30.12)
                ET.SubElement(tags, "param", name="Спальний розмір").text = f"{w} x {l}"
            kg = load_for(o.findtext("title"))
            if not kg and "EMM" in (o.findtext("brand") or ""):
                kg = emm_load(o.findtext("title"))  # навантаження з emm.ua
            if kg and PARAM not in names:
                ET.SubElement(tags, "param", name=PARAM).text = str(kg)
            if FEAT not in names:
                for lab in features_for(o, q_id, q_name):  # кілька значень — окремими param
                    ET.SubElement(tags, "param", name=FEAT).text = lab
        fixed += before != ET.tostring(o)
    write_xml(tree, out_path)
    return sum(1 for _ in tree.getroot().iter("offer")), fixed


if __name__ == "__main__":
    print(build(*sys.argv[1:4]))
