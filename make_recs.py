"""«З цим матрацом радимо» на doctorson (np-widget.js): наматрацник + подушка за ціною матраца.

Правило Ігоря (23.12.2026):
  матрац до 20 000 грн   -> наматрацник FDM Protector 3D Premium Ultra Soft + подушка до 2 000 грн;
  20 000–40 000 грн      -> наматрацник FDM Protector Desert Touch + подушка до 6 000 грн;
  понад 40 000 грн       -> наматрацник Lordflex's + подушка від 5 000 грн.
Ціни/наявність/фото беремо з фіду Prom сайту (гривні). Наматрацник — того ж розміру, що й матрац.
Запуск: python3 make_recs.py src/prom_uk.xml docs/np/recs.json
"""
import json
import re
import sys
import xml.etree.ElementTree as ET

# наматрацники в порядку заміни: якщо потрібного розміру немає в наявності — беремо наступний схожий (Ігор 23.12.2026)
UFT = r"FDM Protector 3D Premium Ultra Soft"
DESERT = r"FDM Protector Desert Touch"
LORD = r"Наматрацник Lordflex"
KARIB = r"^Захисні наматрацники"   # Karibian Descanso

TIERS = [
    {"max": 20000, "prot": [UFT, DESERT], "pmin": 0, "pmax": 2000,
     "pick": ["2724", "2863"]},                       # FDM Orthomed, FDM Air Comfort
    {"max": 40000, "prot": [DESERT, KARIB, UFT], "pmin": 0, "pmax": 6000,
     "pick": ["1411", "2348"]},                       # Karibian Gel-fresh, Lordflex Memory Eco
    {"max": 10 ** 9, "prot": [LORD, KARIB, DESERT, UFT], "pmin": 5000, "pmax": 10 ** 9,
     "pick": ["383", "382"]},                         # Lordflex Memory, Lattice più
]


def size_of(name):
    m = re.search(r"(\d{2,3})\s*[xх×*]\s*(\d{2,3})", name or "")
    return f"{m.group(1)}x{m.group(2)}" if m else None


def main(src, dst):
    items = {}
    for o in ET.parse(src).getroot().iter("offer"):
        n = (o.findtext("name") or "").strip()
        try:
            p = float(o.findtext("price") or 0)
        except ValueError:
            p = 0
        if not p:
            continue
        pic = (o.findtext("picture") or "").replace("/storage/market/small/", "/storage/market/thumb/")
        items[o.get("id")] = {"n": n, "u": o.findtext("url"), "p": round(p), "i": pic,
                              "a": o.get("available") == "true"}
    out = []
    for t in TIERS:
        prot = {}
        for pat in t["prot"]:
            for i, x in items.items():
                s = size_of(x["n"])
                if s and s not in prot and x["a"] and re.search(pat, x["n"], re.I):
                    prot[s] = i
        pil = [i for i in t["pick"] if i in items and items[i]["a"] and t["pmin"] <= items[i]["p"] <= t["pmax"]]
        if len(pil) < 2:  # обрані подушки закінчились — беремо інші з наявних у діапазоні
            extra = sorted((i for i, x in items.items() if x["a"] and re.match(r"Подушка", x["n"])
                            and t["pmin"] <= x["p"] <= t["pmax"] and i not in pil),
                           key=lambda i: -items[i]["p"])
            pil += extra[:2 - len(pil)]
        out.append({"max": t["max"], "prot": prot, "pil": pil})
    used = {i for t in out for i in list(t["prot"].values()) + t["pil"]}
    data = {"tiers": out, "items": {i: items[i] for i in used}}
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print({t["max"]: (len(t["prot"]), t["pil"]) for t in out})


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
