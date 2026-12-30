"""Короткі факти для карток матраців doctorson (замість загальних фраз) і гарантія за брендом.
Результат: docs/np/specs.json = {"/catalog/<кат>/<модель>": "Жорсткість: середня · висота 26 см · гарантія 2 роки"}.
Запуск: python3 make_specs.py src/prom_uk.xml docs/np/specs.json
"""
import collections
import json
import re
import sys
import xml.etree.ElementTree as ET
from urllib.parse import urlparse

from mattress_load import load_for

# гарантія виробника (Ігор, 23.12.2026)
WARRANTY = {"emm": 1, "fdm": 2, "silence": 2, "karibian": 3, "lordflex": 10}
SIZE = re.compile(r"-\d{2,3}-?x-?\d{2,3}$|-\d{2,3}x\d{2,3}$")


def years(n):
    return f"{n} рік" if n == 1 else (f"{n} роки" if n in (2, 3, 4) else f"{n} років")


def warranty(vendor):
    v = (vendor or "").lower()
    for k, n in WARRANTY.items():
        if k in v:
            return n
    return None


def main(src, dst):
    models = collections.defaultdict(lambda: {"z": collections.Counter(), "h": collections.Counter(), "v": "", "kg": None})
    for o in ET.parse(src).getroot().iter("offer"):
        path = urlparse(o.findtext("url") or "").path
        path = re.sub(r"^/(uk|ru)/", "/", path)
        if not path.startswith("/catalog/"):
            continue
        m = models[SIZE.sub("", path)]
        m["v"] = o.findtext("vendor") or m["v"]
        m["kg"] = m["kg"] or load_for(o.findtext("name"))
        for p in o.findall("param"):
            n, t = p.get("name"), (p.text or "").strip()
            if n == "Жорсткість матраца" and t:
                m["z"][t] += 1
            elif n == "Висота матраца" and t:
                m["h"][t] += 1
    out = {}
    for path, m in models.items():
        bits = []
        if m["z"]:
            bits.append("Жорсткість: " + m["z"].most_common(1)[0][0].lower())
        if m["h"]:
            bits.append("висота " + m["h"].most_common(1)[0][0] + " см")
        if m["kg"]:
            bits.append(f"навантаження до {m['kg']} кг на місце")
        w = warranty(m["v"])
        if w:
            bits.append("гарантія " + years(w))
        if len(bits) >= 2:
            out[path] = " · ".join(bits)
    json.dump({"specs": out, "warranty": WARRANTY}, open(dst, "w", encoding="utf-8"), ensure_ascii=False, sort_keys=True)
    print("specs:", len(out))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
