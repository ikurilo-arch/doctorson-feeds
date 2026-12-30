"""Прибирає з фідів сайту порожні картки «new» і подарункові сертифікати (створені помилковим імпортом XLS), щоб вони не пішли на маркетплейси.
Запуск: python3 drop_junk.py файл.xml [файл.xml ...]"""
import re, sys
NO_PHOTO = {"3083", "3084"}  # Silence Vellure 160×200, 180×200
EMM_FLAT_MIN = 15000  # EMM нескручені матраци дорожчі за 15 000 ₴ — теж на маркетплейси (Ігор 30.12.2026; доставка ≈1500 ₴, знижка 30%)

# Ціни з усіх фідів (у фідах Monomarket ціни немає — беремо з Prom/Rozetka за тим самим id)
PRICES = {}
for f in sys.argv[1:]:
    try:
        txt = open(f, encoding="utf-8").read()
    except OSError:
        continue
    for m in re.finditer(r'<offer\b[^>]*\bid="([^"]*)".*?</offer>', txt, re.S):
        p = re.search(r"<price>\s*([\d.]+)\s*</price>", m.group(0))
        cur = re.search(r"<currencyId>\s*(\w+)", m.group(0))
        if p and (not cur or cur.group(1) == "UAH"):
            PRICES.setdefault(m.group(1), float(p.group(1)))

for f in sys.argv[1:]:
    try:
        s = open(f, encoding="utf-8").read()
    except OSError:
        continue
    n = 0
    def cut(m):
        global n
        name = re.search(r"<name(?:_ua)?>\s*(.*?)\s*</name(?:_ua)?>", m.group(0), re.S)
        nm = name.group(1).strip().lower() if name else None
        # порожні «new» і подарункові сертифікати (лише на сайті, Ігор 28.12.2026)
        oid = re.match(r'<offer\b[^>]*\bid="([^"]*)"', m.group(0)) or re.search(r"<code>\s*([^<\s]+)\s*</code>", m.group(0))
        # картки, де замість фото заглушка «Фото незабаром» (у постачальника фото ще немає, Ігор 29.12.2026)
        if oid and oid.group(1) in NO_PHOTO:
            n += 1
            return ""
        # EMM: матраци на маркетплейси лише скручені (Ігор 29.12.2026); подушки й наматрацники — можна
        if (nm is not None and " emm " in f" {nm} " and oid and oid.group(1).isdigit() and int(oid.group(1)) > 3084
                and "скруч" not in nm and "наматра" not in nm and "подуш" not in nm
                and PRICES.get(oid.group(1), 0) <= EMM_FLAT_MIN):
            n += 1
            return ""
        # Samoa — лише на сайті, не на маркетплейси (Ігор, 30.12.2026)
        if re.search(r"(?i)samoa", m.group(0)):
            n += 1
            return ""
        if nm is not None and (nm in ("new", "") or "сертифікат" in nm or "сертификат" in nm):
            n += 1
            return ""
        return m.group(0)
    s = re.sub(r"<offer\b.*?</offer>", cut, s, flags=re.S)
    open(f, "w", encoding="utf-8").write(s)
    print(f, "прибрано карток «new»:", n)
