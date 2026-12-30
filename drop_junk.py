"""Прибирає з фідів сайту порожні картки «new» і подарункові сертифікати (створені помилковим імпортом XLS), щоб вони не пішли на маркетплейси.
Запуск: python3 drop_junk.py файл.xml [файл.xml ...]"""
import re, sys
NO_PHOTO = {"3083", "3084"}  # Silence Vellure 160×200, 180×200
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
        oid = re.match(r'<offer\b[^>]*\bid="([^"]*)"', m.group(0))
        # картки, де замість фото заглушка «Фото незабаром» (у постачальника фото ще немає, Ігор 29.12.2026)
        if oid and oid.group(1) in NO_PHOTO:
            n += 1
            return ""
        # EMM: матраци на маркетплейси лише скручені (Ігор 29.12.2026); подушки й наматрацники — можна
        if (nm is not None and " emm " in f" {nm} " and oid and oid.group(1).isdigit() and int(oid.group(1)) > 3084
                and "скруч" not in nm and "наматра" not in nm and "подуш" not in nm):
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
