"""Максимальне навантаження на одне спальне місце, кг — дані від Ігоря (30.12.2026). Ключ — слово з назви моделі (нижній регістр)."""
LOAD = {
    # FDM
    "absoli": 160, "sirius": 140, "fortuna": 150, "alfa": 110,
    # Silence
    "elara ultra calm": 140, "imperium ultra premium": 160, "lavina natural comfort": 150,
    "bliss": 160, "vellure": 160, "velvet": 160, "prestige": 160, "serenity": 160, "solar": 160,
    "riviera": 140, "diora": 140,  # каталог Silence 2025 (PDF від Ігоря, 30.12.2026)
}
# Karibian Descanso: навантаження лише для підтверджених моделей (Ігор 30.12: «не можуть усі бути до 95»)
KARIBIAN = {"botanic": 95, "continental": 95, "eterna": 95, "innova": 95, "maison": 95, "tribal": 95}
PARAM = "Максимальне навантаження на одне спальне місце, кг"


def load_for(title):
    t = " ".join((title or "").lower().split())
    if "karibian" in t:
        for k, v in KARIBIAN.items():
            if k in t:
                return v
        return None  # навантаження невідоме → картку не відправляємо (Ігор 30.12: не всі Karibian до 95 кг)
    for k, v in LOAD.items():
        if k in t:
            return v
    return None
