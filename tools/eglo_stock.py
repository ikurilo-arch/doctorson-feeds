"""EGLO: залишки Київ -> файл імпорту DoctorDeco (id, storage_4, is_expected).
python3 eglo_stock.py kyiv.xls kyiv_foto.xls site.xml old_site.pkl out.xls"""
import sys, re, collections, xml.etree.ElementTree as ET
import pandas as pd, xlwt
kyiv, kyiv_foto, site, oldpkl, out = sys.argv[1:6]
def nk(a):
    a = str(a).strip(); a = a[:-2] if a.endswith('.0') else a
    a = re.sub(r'^EGLO[-\s]*', '', a, flags=re.I)
    return re.sub(r'\s+', '', a).upper().lstrip('0')
old = pd.read_pickle(oldpkl); old = old[old.vendor == 'EGLO']
cards = {int(r.id): str(r.code) for r in old.itertuples()}
cur = {}
for o in ET.parse(site).getroot().iter('offer'):
    if (o.findtext('vendor') or '').upper() == 'EGLO':
        cards[int(o.get('id'))] = o.findtext('vendor_code') or ''
        cur[int(o.get('id'))] = int(float(o.findtext('stock_quantity') or 0)) if o.get('available') == 'true' else 0
st = collections.Counter()
k = pd.read_excel(kyiv); kf = pd.read_excel(kyiv_foto)
for a, q in list(zip(k.iloc[:, 0], k.iloc[:, 2])) + list(zip(kf.iloc[:, 1], kf.iloc[:, 6])):
    try: q = int(q)
    except Exception: continue
    st[nk(a)] = max(st[nk(a)], q)
rows = []; ch = collections.Counter()
for i, c in sorted(cards.items()):
    q = max(st.get(nk(c), 0), 0) if c else 0
    was = cur.get(i, 0)
    ch['в наявності'] += q > 0; ch['змінилось'] += q != was; ch['з’явилось'] += q > 0 and was == 0; ch['закінчилось'] += q == 0 and was > 0
    rows.append((i, q, 0 if q > 0 else 1))
wb = xlwt.Workbook(); ws = wb.add_sheet('import')
for j, v in enumerate(['id', 'storage_4', 'is_expected']): ws.write(0, j, v)
for j, v in enumerate(['ID', 'ЗАЛИШОК (DOCTORSON КИЕВ)', 'ОЧІКУЄТЬСЯ']): ws.write(1, j, v)
for n, r in enumerate(rows, 2):
    for j, v in enumerate(r): ws.write(n, j, v)
wb.save(out)
codes = {nk(c) for c in cards.values() if c}
print(len(rows), dict(ch), 'Київ: позицій у наявності без картки:', sum(1 for a, v in st.items() if v > 0 and a not in codes))
