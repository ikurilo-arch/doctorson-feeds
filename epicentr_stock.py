"""Легкий файл для «Автооновлення залишків» Епіцентру: тільки id, наявність, ціна."""
import sys, re
src, dst = sys.argv[1], sys.argv[2]
x = open(src, encoding='utf-8').read()
head = re.search(r'<yml_catalog[^>]*>', x).group(0)
out = ['<?xml version="1.0" encoding="UTF-8"?>', head, '<offers>']
for m in re.finditer(r'<offer\b([^>]*)>(.*?)</offer>', x, re.S):
    attrs, body = m.group(1), m.group(2)
    keep = [t for t in ('price', 'price_old', 'availability', 'stock_quantity')
            if re.search('<%s>' % t, body)]
    inner = ''.join(re.search(r'<%s>.*?</%s>' % (t, t), body, re.S).group(0) for t in keep)
    out.append('<offer%s>%s</offer>' % (attrs, inner))
out += ['</offers>', '</yml_catalog>']
open(dst, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
print('epicentr_stock:', len(out) - 5, 'offers')
