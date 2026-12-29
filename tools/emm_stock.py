"""Залишки EMM з Google Drive (папка Ігоря, файл «Київ DD.MM.xls» оновлюється постійно) → файли імпорту для doctorson.
Запуск: python3 tools/emm_stock.py [каталог_виводу]
Виводить: doctorson_emm_zalyshky_kod_DD.MM.xls (ключ «Код товару», картки EMM-…) і doctorson_emm_zalyshky_id_DD.MM.xls (ключ ID, старі картки).
Нові моделі/розміри, яких немає в tools/emm_map.json, друкує списком — для них треба створити картки."""
import csv, io, json, os, re, sys, urllib.request, xlwt, datetime
FOLDER = "1ZSQEeDQbVlLAwfzEJTZSQlZaZ4vnn5Nd"
H = os.path.dirname(os.path.abspath(__file__))
get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=90).read().decode("utf-8", "ignore")
page = get(f"https://drive.google.com/embeddedfolderview?id={FOLDER}")
files = re.findall(r'id="entry-([\w-]+)".*?flip-entry-title">([^<]*)', page, re.S)
if not files: sys.exit("У папці EMM файлів не знайдено")
fid, title = files[0]
rows = list(csv.reader(io.StringIO(get(f"https://docs.google.com/spreadsheets/d/{fid}/gviz/tq?tqx=out:csv"))))
M = json.load(open(os.path.join(H, "emm_map.json")))
key = lambda n: re.sub(r"\s+", " ", n).strip().lower()
q, new = {}, []
for r in rows[1:]:
    if len(r) < 2: continue
    try: n = int(float(r[1] or 0))
    except ValueError: continue
    t = M["map"].get(key(r[0]), "?")
    if t is None: continue   # нестандартний розмір без ціни на emm.ua
    if t == "?":
        if n > 0: new.append((r[0].strip(), n))
        continue
    q[t] = q.get(t, 0) + max(n, 0)
SCANDI = set(M["scandi"])
for t in set(M["map"].values()):
    if t is not None and t not in q and t not in SCANDI: q[t] = 0   # закінчилось (Malmo/Etran — під замовлення 7 днів, не нулимо)
for t in M["old_ids"]: q.setdefault(t, 0)   # старі скручені 160×200
d = datetime.date.today().strftime("%d.%m")
out = sys.argv[1] if len(sys.argv) > 1 else "."
def save(fn, items, by_id):
    wb = xlwt.Workbook(); sh = wb.add_sheet("import")
    H_ = ["id", "article", "price_1", "storage_4"] + ([] if by_id else [""] * 15 + ["code"])
    T_ = ["ID", "АРТИКУЛ", "ЦІНА (ОСНОВНАЯ)", "ЗАЛИШОК (DOCTORSON КИЕВ)"] + ([] if by_id else [""] * 15 + ["КОД ТОВАРУ"])
    if not by_id:
        K = ['id','article','price_1','storage_4','is_archive','is_expected','price_2','curr_code_2','curr_code_1','name_uk','name_ru','cat_id','brand_id','is_hidden','Повний опис 1 UK','Повний опис 1 RU','length','width','height','code']
        TT = ['ID','Артикул','Ціна (основна)','Залишок (DoctorSon Киев)','Архів','Очікується','Ціна (акційна)','Код ISO валюти (акційна)','Код ISO валюти (основна)','Назва UK','Назва RU','Категорія','Виробник','Прихований','Повний опис 1 UK','Повний опис 1 RU','Довжина','Ширина','Висота','Код товару']
        H_, T_ = K, TT
    for c, (a, b) in enumerate(zip(H_, T_)): sh.write(0, c, a); sh.write(1, c, b)
    for i, (k, v) in enumerate(sorted(items, key=str), 2):
        if by_id: sh.write(i, 0, k)
        else: sh.write(i, 19, k)
        sh.write(i, 3, v)
    wb.save(os.path.join(out, fn)); return os.path.join(out, fn)
a = save(f"doctorson_emm_zalyshky_kod_{d}.xls", [(k, v) for k, v in q.items() if isinstance(k, str)], False)
b = save(f"doctorson_emm_zalyshky_id_{d}.xls", [(k, v) for k, v in q.items() if isinstance(k, int)], True)
print("Файл EMM:", title, "| в наявності карток:", sum(1 for v in q.values() if v > 0), "| нуль:", sum(1 for v in q.values() if v == 0))
print(a); print(b)
if new: print("Немає картки на сайті (нові моделі/розміри):"); [print("  ", n, x) for n, x in new]
