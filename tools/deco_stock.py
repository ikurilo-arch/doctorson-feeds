"""Залишки постачальників -> файли імпорту DoctorDeco у порядку шаблону (16 полів):
id, price_1, curr_code_1, is_archive, code, name_uk, name_ru, cat_id, brand_id, descr_uk, descr_ru, storage_4, price_2, curr_code_2, cover, article
Порожні клітинки не імпортуються («Імпортувати порожні значення» вимкнено), тож заповнюємо лише ключ і storage_4."""
import xlwt
FIELDS = ["id", "price_1", "curr_code_1", "is_archive", "code", "name_uk", "name_ru", "cat_id", "brand_id",
          "descr_uk", "descr_ru", "storage_4", "price_2", "curr_code_2", "cover", "article"]
TITLES = ["ID", "ЦІНА (ОСНОВНАЯ)", "КОД ISO ВАЛЮТИ (ОСНОВНАЯ)", "АРХІВ", "КОД ТОВАРУ", "НАЗВА UK", "НАЗВА RU", "КАТЕГОРІЯ",
          "БРЕНД", "ОПИС UK", "ОПИС RU", "ЗАЛИШОК (DOCTORSON КИЕВ)", "ЦІНА (АКЦИОННАЯ)", "КОД ISO ВАЛЮТИ (АКЦИОННАЯ)", "ОБКЛАДИНКА", "АРТИКУЛ"]


def write(rows, out):
    """rows: list of dicts with keys from FIELDS"""
    wb = xlwt.Workbook(); ws = wb.add_sheet("import")
    for j, (f, t) in enumerate(zip(FIELDS, TITLES)):
        ws.write(0, j, f); ws.write(1, j, t)
    for n, r in enumerate(rows, 2):
        for j, f in enumerate(FIELDS):
            if f in r and r[f] not in (None, ""):
                ws.write(n, j, r[f])
    wb.save(out)
