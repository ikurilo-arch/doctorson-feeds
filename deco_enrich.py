"""Дані для карток DoctorDeco на Rozetka, яких немає в експорті сайту (зауваження модератора 23.12.2026).

1. Характеристики зі сторінки товару (Ширина, Глибина, Висота, Діаметр, Вага…): експорт MiruMir
   їх не віддає, тому в Rozetka у сотень карток не було жодного параметра.
2. Оцінка кожного фото: чи це знімок на білому фоні. Rozetka не приймає фото, де поруч стоять
   інші кольори/моделі (інтер'єрні фото «два стільці за столом»), тож у фід ідуть лише фото
   на білому фоні (див. rozetka_clean.py).

Результат зберігається в кеш docs/deco/enrich.json і доповнюється за кожен запуск
(не більше LIMIT нових сторінок), щоб не навантажувати сайт.
Запуск: python3 deco_enrich.py docs/deco/rozetka_uk.xml docs/deco/enrich.json [LIMIT]
"""
import html
import io
import json
import os
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

UA = {"User-Agent": "Mozilla/5.0 (feed-bot)"}
PAIR_RE = re.compile(
    r'goods-characteristics-title">(.*?)</div>\s*<div class="goods-characteristics-name">(.*?)</div>', re.S)


def get(url, timeout=120):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def page_chars(url):
    s = get(url).decode("utf-8", "replace")
    i = s.find("goods-characteristics-content")
    if i < 0:
        return []
    seg = s[i:s.find("good-page-desc-long", i)]
    out, seen = [], set()
    for a, b in PAIR_RE.findall(seg):
        a = html.unescape(re.sub(r"<.*?>", "", a)).strip().rstrip(":")
        b = re.sub(r"\s+", " ", html.unescape(re.sub(r"<.*?>", "", b))).strip()
        if not a or not b or a == "Бренд" or a in seen:
            continue
        seen.add(a)
        out.append([a, b])
    return out


def white_score(pic_url):
    """Частка білих пікселів по краю мініатюри (1.0 = товар на білому фоні)."""
    thumb = pic_url.replace("/storage/market/big/", "/storage/market/thumb/")
    im = Image.open(io.BytesIO(get(thumb, 60))).convert("RGB").resize((64, 64))
    px = im.load()
    border = [px[x, y] for x in range(64) for y in range(64) if x < 3 or y < 3 or x > 60 or y > 60]
    white = sum(1 for p in border if min(p) > 225) / len(border)
    lum = sorted(sum(px[x, y]) // 3 for x in range(64) for y in range(64))
    spread = lum[int(len(lum) * .95)] - lum[int(len(lum) * .05)]
    # майже порожня картинка (макро тканини на білому) — не головне фото
    return round(white if spread > 40 else white * 0.5, 2)


def main(feed, cache_path, limit=150):
    cache = json.load(open(cache_path, encoding="utf-8")) if os.path.exists(cache_path) else {}
    chars = cache.setdefault("chars", {})
    pics = cache.setdefault("pics", {})
    offers = list(ET.parse(feed).getroot().iter("offer"))
    todo_pages = [o for o in offers if o.get("id") not in chars][:limit]
    todo_pics = []
    for o in offers:
        for p in o.findall("picture"):
            f = (p.text or "").rsplit("/", 1)[-1]
            if f and f not in pics and p.text not in todo_pics:
                todo_pics.append(p.text)
    todo_pics = todo_pics[:limit * 8]

    def do_page(o):
        try:
            return o.get("id"), page_chars(o.findtext("url"))
        except Exception as e:
            print("page", o.findtext("url"), e)
            return o.get("id"), None

    def do_pic(u):
        try:
            return u.rsplit("/", 1)[-1], white_score(u)
        except Exception as e:
            print("pic", u, e)
            return u.rsplit("/", 1)[-1], None

    def save():
        with open(cache_path, "w", encoding="utf-8") as f:
            json.dump(cache, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)

    with ThreadPoolExecutor(6) as ex:
        for n, (f, sc) in enumerate(ex.map(do_pic, todo_pics), 1):
            if sc is not None:
                pics[f] = sc
            if n % 200 == 0:
                save()
        for n, (i, ch) in enumerate(ex.map(do_page, todo_pages), 1):
            if ch is not None:
                chars[i] = ch
            if n % 50 == 0:
                save()
    save()
    print(f"сторінок: +{len(todo_pages)} (усього {len(chars)}), фото: +{len(todo_pics)} (усього {len(pics)})")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 150)
