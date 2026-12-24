"""Навантаження/висота/жорсткість Karibian Descanso з ohra.ua (імпортер; Ігор 21.12.2026 — джерело характеристик Karibian).
Дописує в docs/np/model_specs.json. Запуск вручну: python3 ohra_specs.py docs/np/compare.json docs/np/model_specs.json"""
import html, json, re, subprocess, sys, time, urllib.parse, urllib.request

FIX = {"AUTOGRAF": "AUTOGRAPH", "ATOMIC": "ANATOMIC", "EVOLUTION": "EVOLITION", "COMFORT": "COMFORT FR"}


def get(url):   # ohra.ua віддає сторінку повністю лише стиснутою (curl --compressed)
    return subprocess.run(["curl", "-s", "--compressed", "--max-time", "40", url], capture_output=True, check=True).stdout.decode("utf-8", "ignore")


def text(s):
    s = re.sub(r"<script.*?</script>|<style.*?</style>", " ", s, flags=re.S)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s)))


def main(cmp_path, dst):
    c = json.load(open(cmp_path, encoding="utf-8"))["m"]
    spec = json.load(open(dst, encoding="utf-8"))
    for k, m in c.items():
        if "karibian" not in (m.get("b") or "").lower():
            continue
        name = re.sub(r"(?i)^(безпружинний|пружинний)?\s*матрац\s*(karibian descanso)?\s*", "", m["n"]).strip()
        q = FIX.get(name.upper(), name)
        try:
            s = get("https://ohra.ua/search?q=" + urllib.parse.quote(q))
            links = list(dict.fromkeys(re.findall(r'href="(/product/[^"]+)"', s)))
            r = None
            for ln in links[:4]:
                time.sleep(1.5)
                t = text(get("https://ohra.ua" + ln))
                if "Karibian" not in t or not re.search(r"(?i)матрас|матрац", t[:20000]):
                    continue
                mm = re.search(r"Нагрузка на одно спальное место:\s*до\s*(\d{2,3})\s*кг", t)
                if mm:
                    r = {"l": int(mm.group(1))}
                    h = re.search(r"Высота:\s*(\d{1,2})\s*см", t)
                    if h:
                        r["h"] = int(h.group(1))
                    f = re.search(r"Степень жесткости:\s*([а-яё ]+?)\s+(?:Страна|Высота|Тип|Размер)", t)
                    if f:
                        w = f.group(1)
                        r["f"] = ("firm" if "жестче" in w or ("жестк" in w and not re.search("средн|умерен", w))
                                  else "soft" if ("мягк" in w or "мягче" in w) else "medium")
                    r["src"] = "ohra.ua" + ln
                    break
        except Exception as e:
            print("skip", k, e)
            continue
        print(k, q, r)
        if r:
            sp = spec.setdefault(k, {})
            for a, v in r.items():
                if a == "l" or not sp.get(a):
                    sp[a] = v
        time.sleep(1.5)
    json.dump(spec, open(dst, "w", encoding="utf-8"), ensure_ascii=False, indent=0)


if __name__ == "__main__":
    main(*sys.argv[1:3])
