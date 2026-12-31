"""Monomarket: прибирає подарункові сертифікати й матраци Karibian без навантаження на місце з каталогу й offers.json (сертифікати — лише на сайтах, Ігор 28.12.2026).
У каталозі Monomarket назва в <title>/<category>, тому drop_junk.py їх не бачив.
Запуск: python3 mono_drop_certs.py catalog.xml offers.json [catalog.xml offers.json ...]"""
import json, re, sys
from mattress_load import load_for

def is_cert(t):
    t = t.lower()
    return "сертифікат" in t or "сертификат" in t

args = sys.argv[1:]
for cat, off in zip(args[0::2], args[1::2]):
    try:
        s = open(cat, encoding="utf-8").read()
    except OSError:
        continue
    codes = set()
    def cut(m):
        b = m.group(0)
        t = " ".join(re.findall(r"<(?:title|category|vendor_code)>(.*?)</", b, re.S))
        title = (re.search(r"<title>(.*?)</title>", b, re.S) or [None, ""])[1]
        # Karibian без даних про навантаження Monomarket не приймає — не відправляємо (Ігор, 30.12.2026)
        tl = re.sub(r"наматрац\w*", "", t.lower())  # наматрацникам навантаження не потрібне
        no_load = "karibian" in title.lower() and "матрац" in tl and load_for(title) is None
        # порожні службові картки сайту «new» (без назви й фото) — Monomarket їх не приймає (474 «Не завантажились», 31.12.2026)
        junk = re.search(r"<category>\s*new\s*</category>", b) is not None
        if is_cert(t) or no_load or junk:
            c = re.search(r"<code>(.*?)</code>", b)
            if c: codes.add(c.group(1).strip())
            return ""
        return b
    s = re.sub(r"[ \t]*<offer>.*?</offer>\n?", cut, s, flags=re.S)
    open(cat, "w", encoding="utf-8").write(s)
    try:
        d = json.load(open(off, encoding="utf-8"))
        before = len(d["data"])
        d["data"] = [x for x in d["data"] if str(x.get("code")) not in codes]
        d["total"] = len(d["data"])
        json.dump(d, open(off, "w", encoding="utf-8"), ensure_ascii=False)
        print(cat, "прибрано (сертифікати, Karibian без навантаження):", len(codes), "| offers:", before, "→", len(d["data"]))
    except (OSError, ValueError, KeyError):
        print(cat, "прибрано (сертифікати, Karibian без навантаження):", len(codes))
