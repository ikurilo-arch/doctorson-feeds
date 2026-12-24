"""Прибирає з фідів сайту порожні картки «new» (створені помилковим імпортом XLS), щоб вони не пішли на маркетплейси.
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
        if name and name.group(1).strip().lower() in ("new", ""):
            n += 1
            return ""
        return m.group(0)
    s = re.sub(r"<offer\b.*?</offer>", cut, s, flags=re.S)
    open(f, "w", encoding="utf-8").write(s)
    print(f, "прибрано карток «new»:", n)
