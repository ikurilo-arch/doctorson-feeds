"""Максимальне навантаження на одне спальне місце, кг — дані від Ігоря (30.12.2026). Ключ — слово з назви моделі (нижній регістр)."""
LOAD = {
    # FDM
    "absoli": 160, "sirius": 140, "fortuna": 150, "alfa": 110,
    # Silence
    "elara ultra calm": 140, "imperium ultra premium": 160, "lavina natural comfort": 150,
    "bliss": 160, "vellure": 160, "velvet": 160, "prestige": 160, "serenity": 160, "solar": 160,
    "riviera": 140, "diora": 140,  # каталог Silence 2025 (PDF від Ігоря, 30.12.2026)
}
# Karibian Descanso: усі моделі, крім Grand Palace, — до 95 кг (менеджер через Ігоря, 30.12.2026)
KARIBIAN = {"botanic": 95, "continental": 95, "eterna": 95, "innova": 95, "maison": 95, "tribal": 95}
PARAM = "Максимальне навантаження на одне спальне місце, кг"


def load_for(title):
    t = " ".join((title or "").lower().split())
    if "karibian" in t:
        # «усі моделі, крім Grand Palace, — до 95 кг»: правило на весь бренд, не лише на перелічені моделі
        if "grand palace" in t:
            return None
        for k, v in KARIBIAN.items():
            if k in t:
                return v
        return 95
    for k, v in LOAD.items():
        if k in t:
            return v
    return None
