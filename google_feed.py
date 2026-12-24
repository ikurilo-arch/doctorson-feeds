"""Фід Google Merchant Center (і Meta/Facebook-каталогу) для doctorson.com.ua.
Запуск: python3 google_feed.py docs/rozetka_uk.xml docs/google_son.xml
Беремо лише товари doctorson (id без «D»), формат RSS 2.0 з простором імен g:.
"""
import html
import re
import sys
import xml.etree.ElementTree as ET

G = "http://base.google.com/ns/1.0"
ET.register_namespace("g", G)
CAT = {
    "Безпружинні матраци": "Furniture > Beds & Accessories > Mattresses",
    "Пружинні матраци": "Furniture > Beds & Accessories > Mattresses",
    "Топери": "Home & Garden > Linens & Bedding > Bedding > Mattress Protectors > Mattress Pads",
    "Наматрацники": "Home & Garden > Linens & Bedding > Bedding > Mattress Protectors",
    "Подушки": "Home & Garden > Linens & Bedding > Bedding > Pillows",
    "Ковдри": "Home & Garden > Linens & Bedding > Bedding > Quilts & Comforters",
}
SIZE_RE = re.compile(r"\s*\d{2,3}\s*[×xх]\s*\d{2,3}(\s*см)?\s*$", re.I)


def text(h, n=4900):
    t = re.sub(r"<(br|/p|/li)[^>]*>", "\n", h or "", flags=re.I)
    t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    t = re.sub(r"[ \t]+", " ", t)
    t = re.sub(r"\s*\n\s*", "\n", t).strip()
    return t[:n]


def main(src, dst):
    root = ET.parse(src).getroot()
    cats = {c.get("id"): (c.text or "").strip() for c in root.iter("category")}
    rss = ET.Element("rss", {"version": "2.0"})
    ch = ET.SubElement(rss, "channel")
    ET.SubElement(ch, "title").text = "Doctor Son — матраци та товари для сну"
    ET.SubElement(ch, "link").text = "https://doctorson.com.ua/uk"
    ET.SubElement(ch, "description").text = "Офіційний дилер матраців Lordflex's, Karibian Descanso, FDM, Silence, EMM"
    n = 0
    for o in root.iter("offer"):
        oid = o.get("id", "")
        if oid.startswith("D"):
            continue
        name = (o.findtext("name_ua") or o.findtext("name") or "").strip()
        price = (o.findtext("price") or "").strip()
        pic = (o.findtext("picture") or "").strip().replace("/storage/market/small/", "/storage/market/big/")
        url = (o.findtext("url") or "").strip()
        if not (name and price and pic and url):
            continue
        url = url.replace("https://doctorson.com.ua/catalog/", "https://doctorson.com.ua/uk/catalog/")
        params = {p.get("name"): (p.text or "").strip() for p in o.findall("param")}
        cat = cats.get(o.findtext("categoryId"), "")
        it = ET.SubElement(ch, "item")

        def g(tag, val):
            if val:
                ET.SubElement(it, "{%s}%s" % (G, tag)).text = str(val)
        g("id", oid)
        g("title", name[:150])
        g("description", text(o.findtext("description_ua") or o.findtext("description")) or name)
        g("link", url)
        g("image_link", pic)
        avail = o.get("available") == "true"
        g("availability", "in_stock" if avail else "out_of_stock")
        old = (o.findtext("price_old") or "").strip()
        if old and float(old) > float(price):
            g("price", "%s UAH" % old)
            g("sale_price", "%s UAH" % price)
        else:
            g("price", "%s UAH" % price)
        g("brand", (o.findtext("vendor") or "").strip())
        g("condition", "new")
        g("identifier_exists", "no")
        g("mpn", oid)
        g("google_product_category", CAT.get(cat))
        g("product_type", "Doctor Son > " + cat if cat else "")
        g("item_group_id", "g" + re.sub(r"\W+", "-", SIZE_RE.sub("", name).lower()).strip("-")[:48])
        size = params.get("Розмір матраца") or (o.findtext("vendor_code") or "")
        if re.search(r"\d+\s*[x×х]\s*\d+", size):
            g("size", re.sub(r"\s*[x×х]\s*", "×", size.strip()) + " см")
        if params.get("Матеріал чохла") or params.get("Наповнювач"):
            g("material", (params.get("Наповнювач") or params.get("Матеріал чохла"))[:200])
        sh = ET.SubElement(it, "{%s}shipping" % G)
        ET.SubElement(sh, "{%s}country" % G).text = "UA"
        ET.SubElement(sh, "{%s}price" % G).text = "0 UAH"
        for k, lbl in (("Жорсткість матраца", "Жорсткість"), ("Висота матраца", "Висота, см"), ("Гарантія", "Гарантія"), ("Країна-виробник", "Країна")):
            if params.get(k):
                d = ET.SubElement(it, "{%s}product_detail" % G)
                ET.SubElement(d, "{%s}attribute_name" % G).text = lbl
                ET.SubElement(d, "{%s}attribute_value" % G).text = params[k][:100]
        n += 1
    ET.indent(rss)
    ET.ElementTree(rss).write(dst, encoding="utf-8", xml_declaration=True)
    print("google feed:", n)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
