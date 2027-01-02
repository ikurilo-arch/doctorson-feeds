"""EMM: максимальне навантаження на спальне місце за моделлю (дані з emm.ua, «Характеристики → Навантаження»).
Лише матраци; для мінiматраців/топерів emm.ua навантаження не вказує — не вигадуємо."""
import json, os, re
_M = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "emm_load.json"), encoding="utf-8"))
_K = sorted(_M, key=len, reverse=True)
def _n(s): return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", s.lower().replace("&", " ").replace("’", ""))).strip()
def emm_load(title):
    n = " " + _n(title or "") + " "
    for k in _K:
        if " " + k + " " in n: return _M[k]
    for k in _K:  # без назви серії: «Palmera Brisa» -> «brisa» не беремо, лише 2+ слова
        k2 = " ".join(k.split()[1:])
        if len(k2.split()) >= 2 and not re.fullmatch(r"[\d\sв]+", k2) and " " + k2 + " " in n: return _M[k]
    return None


_F = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "emm_feat.json"), encoding="utf-8"))
_FK = sorted(_F, key=len, reverse=True)
def emm_feat(title):
    """Ознаки моделі з emm.ua: removable (Тип чохла: Знімний), two_sided (жорсткість сторін різна), zones, memory."""
    n = " " + _n(title or "") + " "
    for k in _FK:
        if " " + k + " " in n: return set(_F[k])
    for k in _FK:
        k2 = " ".join(k.split()[1:])
        if len(k2.split()) >= 2 and " " + k2 + " " in n: return set(_F[k])
    return set()
