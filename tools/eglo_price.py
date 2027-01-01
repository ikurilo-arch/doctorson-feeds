"""EGLO: нова роздрібна ціна (прайс з 01.01.27) -> файл імпорту DoctorDeco (id, price_1, curr_code_1).
python3 eglo_price.py price27.xlsx site.xml old_site.pkl|- out.xls"""
import sys, re, collections, xml.etree.ElementTree as ET
import pandas as pd, xlwt
price, site, oldpkl, out = sys.argv[1:5]
def nk(a):
    a = str(a).strip(); a = a[:-2] if a.endswith('.0') else a
    a = re.sub(r'^EGLO[-\s]*', '', a, flags=re.I)
    return re.sub(r'\s+', '', a).upper().lstrip('0')
P = {}
pl = pd.read_excel(price)
for a, p in zip(pl.iloc[:, 0], pl.iloc[:, 2]):
    try: P[nk(a)] = int(round(float(p)))
    except Exception: pass
cards = {}
if oldpkl not in ('-', '') and __import__('os').path.exists(oldpkl):   # pkl старого сайту необов'язковий
    old = pd.read_pickle(oldpkl); old = old[old.vendor == 'EGLO']
    cards = {int(r.id): (str(r.code), float(r.price_old or r.price or 0)) for r in old.itertuples()}
for o in ET.parse(site).getroot().iter('offer'):
    if (o.findtext('vendor') or '').upper() == 'EGLO':
        cards[int(o.get('id'))] = (o.findtext('vendor_code') or '', float(o.findtext('price_old') or o.findtext('price') or 0))
rows = []; up = []; c = collections.Counter()
for i, (code, cur) in sorted(cards.items()):
    p = P.get(nk(code))
    if not p: c['немає в прайсі'] += 1; continue
    if abs(p - cur) < 1: c['без змін'] += 1; continue
    c['змінилась'] += 1; rows.append((i, p, 980)); up.append(p / cur - 1 if cur else 0)
wb = xlwt.Workbook(); ws = wb.add_sheet('import')
for j, v in enumerate(['id', 'price_1', 'curr_code_1']): ws.write(0, j, v)
for j, v in enumerate(['ID', 'ЦІНА (ОСНОВНАЯ)', 'КОД ISO ВАЛЮТИ (ОСНОВНАЯ)']): ws.write(1, j, v)
for n, r in enumerate(rows, 2):
    for j, v in enumerate(r): ws.write(n, j, v)
wb.save(out)
s = sorted(up)
print(dict(c), 'медіана зміни %:', round(100 * s[len(s) // 2], 1) if s else 0, 'знижень:', sum(x < -0.005 for x in up), 'підвищень >15%:', sum(x > 0.15 for x in up))
