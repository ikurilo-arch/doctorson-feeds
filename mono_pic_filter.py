"""Monomarket відхиляє товари з «Фото замалого розміру». Прибираємо з каталогу DoctorDeco фото,
менші за MIN px по меншій стороні; якщо у товару не лишилось жодного фото — товар не вивантажуємо.
Розміри фото кешуються (читаємо лише початок файлу), за прогін — не більше LIMIT нових перевірок.
Запуск: python3 mono_pic_filter.py docs/deco/monomarket_catalog.xml docs/deco/pic_sizes.json"""
import json, os, sys, time, urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from PIL import ImageFile

MIN = 600  # 1064×703 Monomarket приймає, 575×407 — «замалий»
LIMIT = 4000
BUDGET = 600
UA = {"User-Agent": "Mozilla/5.0 (compatible; DoctorDecoFeed)"}


def size(url):
    p = ImageFile.Parser()
    for rng in ("bytes=0-65535", None):
        try:
            h = dict(UA)
            if rng:
                h["Range"] = rng
            data = urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=30).read()
            p.feed(data)
            if p.image:
                return list(p.image.size)
        except Exception:
            pass
    return None


def main(cat_path, cache_path):
    cache = json.load(open(cache_path)) if os.path.exists(cache_path) else {}
    tree = ET.parse(cat_path)
    root = tree.getroot()
    offers = root.find("offers")
    urls = {p.text for p in root.iter("picture") if p.text}
    todo = [u for u in urls if u not in cache][:LIMIT]
    t = time.time()
    with ThreadPoolExecutor(8) as ex:
        for k in range(0, len(todo), 200):   # частинами: зберігаємо кеш і не виходимо за BUDGET секунд
            part = todo[k:k + 200]
            for u, s in zip(part, ex.map(size, part)):
                if s:
                    cache[u] = s
            json.dump(cache, open(cache_path, "w"), separators=(",", ":"))
            if time.time() - t > BUDGET:
                break
    json.dump(cache, open(cache_path, "w"), separators=(",", ":"))
    small = lambda u: u in cache and min(cache[u]) < MIN
    rm_pics = rm_off = 0
    for o in list(offers):
        il = o.find("image_link")
        if il is None:
            continue
        for p in list(il):
            if small(p.text):
                il.remove(p)
                rm_pics += 1
        if not list(il):
            offers.remove(o)
            rm_off += 1
    ET.indent(tree)
    tree.write(cat_path, encoding="utf-8", xml_declaration=True)
    print(f"перевірено нових фото: {len(todo)} за {time.time() - t:.0f} с; прибрано малих фото: {rm_pics}, товарів без фото: {rm_off}")


if __name__ == "__main__":
    main(*sys.argv[1:3])
