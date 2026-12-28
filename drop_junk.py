"""Прибирає з фідів сайту порожні картки «new» і подарункові сертифікати (створені помилковим імпортом XLS), щоб вони не пішли на маркетплейси.
Запуск: python3 drop_junk.py файл.xml [файл.xml ...]"""
import re, sys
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
        if nm is not None and (nm in ("new", "") or "сертифікат" in nm or "сертификат" in nm):
            n += 1
            return ""
        return m.group(0)
    s = re.sub(r"<offer\b.*?</offer>", cut, s, flags=re.S)
    open(f, "w", encoding="utf-8").write(s)
    print(f, "прибрано карток «new»:", n)
