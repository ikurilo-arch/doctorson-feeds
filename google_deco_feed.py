"""Фід Google Merchant Center (безкоштовні оголошення Google Покупки + Meta) для doctordeco.com.ua.
Запуск: python3 google_deco_feed.py docs/deco/rozetka_uk.xml docs/google_deco.xml
Лише товари в наявності; повний шлях категорії, категорія Google, безкоштовна доставка, термін доставки 1–3 дні."""
import html, re, sys
import xml.etree.ElementTree as ET

G = "http://base.google.com/ns/1.0"
ET.register_namespace("g", G)
# корінь/підрозділ → категорія Google (за ключовими словами шляху)
GC = [("Годинник", "Home & Garden > Decor > Clocks"), ("Дзеркал", "Home & Garden > Decor > Mirrors"), ("Килим", "Home & Garden > Decor > Rugs"),
      ("Бра|Настінн", "Home & Garden > Lighting > Lighting Fixtures > Wall Light Fixtures"),
      ("Люстр|Підвіс|Кришталев", "Home & Garden > Lighting > Lighting Fixtures > Chandeliers"),
      ("Стельов|Накладн|Врізн|Точеч|Вбудован|Трек|Магніт|Спрямован|Архітектур", "Home & Garden > Lighting > Lighting Fixtures > Ceiling Light Fixtures"),
      ("Торшер|Настільн", "Home & Garden > Lamps"),
      ("Вуличн|Стовпчик|вкопується|Прожектор", "Home & Garden > Lighting > Lighting Fixtures"),
      ("Світло", "Home & Garden > Lighting"),
      ("Стільц", "Furniture > Chairs > Kitchen & Dining Room Chairs"), ("Крісл", "Furniture > Chairs > Arm Chairs, Recliners & Sleeper Chairs"),
      ("Диван", "Furniture > Sofas"), ("Обідні столи|Барний стіл", "Furniture > Tables > Kitchen & Dining Room Tables"),
      ("Журнальн|Консол", "Furniture > Tables > Accent Tables"), ("Банкетк|Пуф", "Furniture > Benches"), ("Стелаж|Полиц", "Furniture > Shelving"),
      ("Тумб", "Furniture > Cabinets & Storage"), ("Меблі", "Furniture"),
      ("Килим", "Home & Garden > Decor > Rugs"), ("Ваз", "Home & Garden > Decor > Vases"), ("Дзеркал", "Home & Garden > Decor > Mirrors"),
      ("Годинник", "Home & Garden > Decor > Clocks"), ("Квіти", "Home & Garden > Decor > Artificial Flora"), ("Горщик", "Home & Garden > Decor > Planters"),
      ("Полотно|Картин", "Home & Garden > Decor > Artwork"), ("", "Home & Garden > Decor")]


UA = [("Wall Light", "Настінний світильник"), ("Chandeliers", "Підвісний світильник"), ("Ceiling", "Стельовий світильник"), ("Lamps", "Лампа"),
      ("Lighting", "Світильник"), ("Dining Room Chairs", "Стілець"), ("Arm Chairs", "Крісло"), ("Sofas", "Диван"), ("Dining Room Tables", "Обідній стіл"),
      ("Accent Tables", "Журнальний столик"), ("Benches", "Банкетка"), ("Shelving", "Стелаж"), ("Cabinets", "Тумба"), ("Rugs", "Килим"), ("Vases", "Ваза"),
      ("Mirrors", "Дзеркало"), ("Clocks", "Годинник"), ("Flora", "Декоративні квіти"), ("Planters", "Кашпо"), ("Artwork", "Картина"), ("Decor", "Декор")]


def text(h, n=4900):
    t = re.sub(r"<(br|/p|/li)[^>]*>", "\n", h or "", flags=re.I)
    t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    t = re.sub(r"[ \t]+", " ", t)
    return re.sub(r"\s*\n\s*", "\n", t).strip()[:n]


def main(src, dst, catalog="docs/np/deco_catalog.json"):
    r = ET.parse(src).getroot()
    cats = {c.get("id"): (c.get("parentId"), (c.text or "").strip()) for c in r.iter("category")}

    def path(cid):
        p = []
        while cid in cats:
            p.append(cats[cid][1]); cid = cats[cid][0]
        return list(reversed(p))
    rss = ET.Element("rss", {"version": "2.0"}); ch = ET.SubElement(rss, "channel")
    ET.SubElement(ch, "title").text = "Doctor Deco — світло, меблі та декор"
    ET.SubElement(ch, "link").text = "https://doctordeco.com.ua/uk"
    ET.SubElement(ch, "description").text = "Світло, меблі та декор зі складу в Києві. Безкоштовна доставка по Україні"
    n = 0
    offers = list(r.iter("offer"))
    # товари в наявності, яких немає в експорті сайту (без галочок маркетплейсів) — з повного каталогу crawl_deco.py
    try:
        import json
        have = {o.get("id") for o in offers}
        for x in json.load(open(catalog, encoding="utf-8")).get("d", []):
            if not x.get("av") or x.get("p", 0) <= 0 or str(x["id"]) in have:
                continue
            o = ET.Element("offer", {"id": str(x["id"]), "available": "true"})
            cid = next((str(c) for c in x.get("c", []) if str(c) in cats), "")
            for k, v in (("name", x["n"]), ("price", str(x["p"])), ("url", x["u"]), ("picture", x["i"].replace("/market/small/", "/market/big/")),
                         ("categoryId", cid), ("vendor", x.get("b", "")), ("price_old", str(x.get("o") or ""))):
                ET.SubElement(o, k).text = v
            if cid:
                offers.append(o)
    except Exception as e:
        print("каталог не підключено:", e)
    for o in offers:
        name = (o.findtext("name") or "").strip(); price = (o.findtext("price") or "").strip()
        url = (o.findtext("url") or "").strip(); pics = [p.text.strip() for p in o.findall("picture") if p.text]
        if not (name and price and url and pics) or float(price) <= 0 or o.get("available") != "true":
            continue
        pth = path(o.findtext("categoryId") or "")
        ps = " / ".join(pth)
        brand = (o.findtext("vendor") or "").strip()
        par = [(p.get("name"), (p.text or "").strip()) for p in o.findall("param") if (p.text or "").strip()]
        it = ET.SubElement(ch, "item")

        def g(tag, val):
            if val:
                ET.SubElement(it, "{%s}%s" % (G, tag)).text = str(val)
        desc = text(o.findtext("description"))
        if len(desc) < 60:
            desc = (name + ". " + (pth[-1] if pth else "") + (" від " + brand if brand else "") + ". В наявності на складі в Києві, безкоштовна доставка по Україні за 1–3 дні. "
                    + " ".join("%s: %s." % kv for kv in par[:8])).strip()
        gc = next(v for k, v in GC if not k or re.search(k, ps))
        title = name
        if not re.match(r"[А-Яа-яІіЇїЄєҐґ]", name):   # латинська назва моделі → додаємо, що це за товар
            title = (next((u for k, u in UA if k in gc), "") + " " + (brand + " " if brand.lower() not in name.lower() else "") + name).strip()
        g("id", "deco" + o.get("id")); g("title", title[:150]); g("description", desc); g("link", url)
        g("image_link", pics[0])
        for p in pics[1:10]:
            g("additional_image_link", p)
        g("availability", "in_stock")
        old = (o.findtext("price_old") or "").strip()
        if old and float(old) > float(price):
            g("price", "%s UAH" % old); g("sale_price", "%s UAH" % price)
        else:
            g("price", "%s UAH" % price)
        g("brand", brand or "Doctor Deco"); g("condition", "new"); g("identifier_exists", "no")
        g("mpn", (o.findtext("vendor_code") or o.get("id")).strip()[:70])
        g("google_product_category", gc)
        g("product_type", "Doctor Deco > " + " > ".join(pth))
        col = dict(par).get("Колір")
        if col:
            g("color", col[:40])
        sh = ET.SubElement(it, "{%s}shipping" % G)
        for k, v in (("country", "UA"), ("price", "0 UAH"), ("min_handling_time", "0"), ("max_handling_time", "1"), ("min_transit_time", "1"), ("max_transit_time", "3")):
            ET.SubElement(sh, "{%s}%s" % (G, k)).text = v
        for k, v in par[:10]:
            d = ET.SubElement(it, "{%s}product_detail" % G)
            ET.SubElement(d, "{%s}attribute_name" % G).text = k[:140]
            ET.SubElement(d, "{%s}attribute_value" % G).text = v[:100]
        n += 1
    ET.indent(rss)
    ET.ElementTree(rss).write(dst, encoding="utf-8", xml_declaration=True)
    print("google deco feed:", n)


if __name__ == "__main__":
    main(*sys.argv[1:])
