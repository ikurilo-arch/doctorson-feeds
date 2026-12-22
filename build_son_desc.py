"""Короткі описи для карток каталогу doctorson, у яких сайт не показує опису.
Обходить каталог, для карток без опису бере перші речення з «Опис товару» на сторінці товару.
Результат: docs/np/son-desc.json  {"/uk/catalog/...": "текст"} — його підставляє np-widget.js."""
import html, json, re, sys, time, urllib.request
from urllib.parse import urlparse

BASE = "https://doctorson.com.ua"
CATS = ["prughinnye-matrasy", "matrasy-iz-waterform", "matrasy-iz-lateksa", "podushki", "reshetki", "krovati", "aksessuary"]
MAX = 190
STOP = re.compile(r"(?i)доставк|оплат|телефон|\+38|http|www|ціна|грн|замов")


def get(u):
    for i in range(3):
        try:
            req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0 (doctorson-feeds)"})
            return urllib.request.urlopen(req, timeout=40).read().decode("utf-8", "replace")
        except Exception:
            time.sleep(2 + i * 3)
    return ""


def text_of(h):
    h = re.sub(r"(?is)<(script|style|svg)[^>]*>.*?</\1>", " ", h)
    h = re.sub(r"(?i)<br\s*/?>|</p>|</li>|</h\d>", ". ", h)
    t = html.unescape(re.sub(r"<[^>]+>", " ", h))
    t = re.sub(r"\s+", " ", t).strip()
    t = re.sub(r"([!?])\s*\.", r"\1", t)
    return re.sub(r"\s*\.\s*(\.\s*)+", ". ", t)


def short(t):
    out = ""
    for s in re.split(r"(?<=[.!?])\s+", t):
        s = s.strip(" .")
        if len(s.split()) < 4 or STOP.search(s) or ":" in s[:40]:
            continue
        letters = re.sub(r"[^A-Za-zА-Яа-яІіЇїЄєҐґ]", "", s)
        if letters and sum(ch.isupper() for ch in letters) > 0.6 * len(letters):
            s = s[0] + s[1:].lower()
        if s[-1] not in "!?":
            s += "."
        cand = (out + " " + s).strip()
        if len(cand) > MAX and out:
            break
        out = cand
        if len(out) > 110:
            break
    if len(out) > MAX + 40:
        out = out[:MAX].rsplit(" ", 1)[0] + "…"
    return out


def desc_from_page(h):
    m = re.search(r"(?is)Опис товару.*?<div class=\"faq__answer[^\"]*\">(.*?)</div>\s*</div>", h)
    return short(text_of(m.group(1))) if m else ""


def main(dst):
    out, seen = {}, set()
    for c in CATS:
        for page in range(1, 30):
            h = get(f"{BASE}/uk/catalog/{c}" + (f"?page={page}" if page > 1 else ""))
            cards = re.split(r'<div class="\s*good">', h)[1:]
            if not cards:
                break
            for cd in cards:
                m = re.search(r'href="([^"]+)"\s*class="good__title">([^<]*)<', cd)
                if not m or "good__desk" in cd:
                    continue
                path = urlparse(m.group(1)).path
                if path in seen:
                    continue
                seen.add(path)
                d = desc_from_page(get(BASE + path))
                if d:
                    out[path] = d
                    out[path.replace("/uk/", "/ru/", 1)] = d
            if f"page={page + 1}" not in h:
                break
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=0, sort_keys=True)
    print("cards without desc:", len(seen), "filled:", len(out) // 2)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "docs/np/son-desc.json")
