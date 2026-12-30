"""Максимальне навантаження на одне спальне місце, кг — дані від Ігоря (30.12.2026). Ключ — слово з назви моделі (нижній регістр)."""
LOAD = {
    # FDM
    "absoli": 160, "sirius": 140, "fortuna": 150, "alfa": 110,
    # Silence
    "elara ultra calm": 140, "imperium ultra premium": 160, "lavina natural comfort": 150,
}
PARAM = "Максимальне навантаження на одне спальне місце, кг"


def load_for(title):
    t = " ".join((title or "").lower().split())
    for k, v in LOAD.items():
        if k in t:
            return v
    return None
