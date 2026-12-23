"""Лічильник відгуків doctorson для головної сторінки (np-widget.js, initSonTrust).
Проходить сторінки https://doctorson.com.ua/uk/reviews?page=N, рахує відгуки і середню оцінку.
Запуск: python3 make_reviews.py docs/np/reviews.json
"""
import json
import re
import sys
import time
import urllib.request

BASE = "https://doctorson.com.ua/uk/reviews?page={}"


def page(n):
    req = urllib.request.Request(BASE.format(n), headers={"User-Agent": "Mozilla/5.0 (doctorson-feeds)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "ignore")


def main(dst):
    count, stars, first = 0, [], None
    for n in range(1, 200):
        s = page(n)
        blocks = s.split('class="lead"')[1:]
        if not blocks:
            break
        for b in blocks:
            m = re.search(r'lead__rating">\s*<span style="width:\s*(\d+)%', b)
            d = re.search(r'lead__date[^>]*>\s*([\d.]+)', b)
            count += 1
            if m:
                stars.append(int(m.group(1)) / 20)
            if d:
                first = d.group(1)
        if len(blocks) < 8:
            break
        time.sleep(0.5)
    if not count:
        print("reviews: не знайшов відгуків — файл не змінюю")
        return
    data = {"count": count, "avg": round(sum(stars) / len(stars), 1) if stars else 5.0, "since": first}
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    print("reviews:", data)


if __name__ == "__main__":
    main(sys.argv[1])
