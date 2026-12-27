"""Колір товару DoctorDeco за головним фото — для обов'язкових полів Епіцентру, коли у фіді кольору немає.
Кеш: epicentr/img_colors.json {offer_id: колір}. За запуск — не більше LIMIT нових фото, з паузою (наш сайт, не навантажуємо)."""
import io, json, os, re, sys, time, urllib.request
import xml.etree.ElementTree as ET
from PIL import Image

CACHE = "epicentr/img_colors.json"
LIMIT = int(os.environ.get("COLOR_LIMIT", "600"))


def hue(p):
    r, g, b = p
    mx, mn = max(p), min(p)
    if mx == mn:
        return 0
    if mx == r:
        return (60 * ((g - b) / (mx - mn))) % 360
    if mx == g:
        return 60 * ((b - r) / (mx - mn)) + 120
    return 60 * ((r - g) / (mx - mn)) + 240


def classify(im):
    im = im.convert("RGB")
    im.thumbnail((160, 160))
    px = list(im.get_flattened_data() if hasattr(im, "get_flattened_data") else im.getdata())
    fg = [p for p in px if not (min(p) > 225 and max(p) - min(p) < 20)]   # фон білий
    if len(fg) < len(px) * 0.01:
        return "білий"
    sat = [p for p in fg if max(p) > 60 and (max(p) - min(p)) / max(p) > 0.35]
    if len(sat) > len(fg) * 0.3:                 # переважає кольорова частина
        hs = sorted(hue(p) for p in sat)
        h = hs[len(hs) // 2]
        v = sorted(max(p) for p in sat)[len(sat) // 2]
        if h < 15 or h >= 340:
            return "червоний" if v > 120 else "коричневий"
        if h < 48:
            return "коричневий" if v < 130 else "золотий" if h > 30 else "помаранчевий"
        if h < 70:
            return "жовтий" if v > 170 else "золотий"
        if h < 170:
            return "зелений"
        if h < 260:
            return "синій"
        return "фіолетовий" if h < 300 else "рожевий"
    vs = sorted(sum(p) / 3 for p in fg)
    v = vs[len(vs) // 2]
    warm = sorted(hue(p) for p in fg if max(p) - min(p) > 15)
    if v > 190:
        return "бежевий" if len(warm) > len(fg) * 0.5 and 20 < warm[len(warm) // 2] < 60 else "білий"
    if v < 80:
        return "чорний"
    if len(warm) > len(fg) * 0.5 and 15 < warm[len(warm) // 2] < 50:
        return "коричневий" if v < 140 else "бежевий"
    return "сірий"


def main(src):
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    root = ET.parse(src).getroot()
    done = 0
    for o in root.iter("offer"):
        oid = o.get("id") or ""
        if not oid.startswith("D") or oid in cache:
            continue
        if any(x.get("name") in ("Колір", "Група кольорів") for x in o.findall("param")):
            continue
        pic = next((x.text.strip() for x in o.findall("picture") if x.text), None)
        if not pic:
            continue
        if done >= LIMIT:
            break
        try:
            req = urllib.request.Request(pic, headers={"User-Agent": "Mozilla/5.0 (feed-color)"})
            cache[oid] = classify(Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=30).read())))
        except Exception as ex:
            print("color skip", oid, ex)
        done += 1
        time.sleep(0.3)
    json.dump(cache, open(CACHE, "w"), ensure_ascii=False, indent=0, sort_keys=True)
    print({"colors_new": done, "colors_total": len(cache)})


if __name__ == "__main__":
    main(sys.argv[1])
