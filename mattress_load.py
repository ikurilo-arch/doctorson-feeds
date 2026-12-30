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
NO_LIMIT = "Без обмежень"
# Порядок важливий: специфічніші назви раніше (cashmere new grey перед cashmere v4)
KARIBIAN = {"botanic": 95, "continental": 95, "eterna": 95, "maison": 95, "tribal": 95,
            # Ігор 30.12.2026 (17 моделей)
            "address cooler": 110, "aqua": 95, "biosilk": NO_LIMIT, "boutique": NO_LIMIT,
            "brilliance": NO_LIMIT, "cashmere new grey": 95, "cashmere": 95,
            "evolution": NO_LIMIT, "evolition": NO_LIMIT, "hedonist": 110, "innova": NO_LIMIT,
            "kenzzo": 110, "kenzo": 110, "linen": 95, "maximum 10": 110, "modal": 95,
            "premium 2.0 cooler": NO_LIMIT, "spinal": 95, "solid firm": NO_LIMIT,
            # За серіями прайсу Karibian (гурт від 23.06.2026), Ігор 30.12.2026:
            # PLATINUM і POCKET SPRING — без обмежень, GOLD — 110, SILVER — 95
            "autograf": NO_LIMIT, "autograph": NO_LIMIT,
            "coocum": NO_LIMIT, "habitat": NO_LIMIT, "magnificent": NO_LIMIT, "ocean nature": NO_LIMIT,
            "olympia": NO_LIMIT, "organic": NO_LIMIT, "orthopedic": NO_LIMIT, "sienna": NO_LIMIT,
            "solid": NO_LIMIT, "the unique": NO_LIMIT, "premium": NO_LIMIT,
            "iceberg": 110, "merino": 110,
            "comfort": 95, "damac": 95, "eleva": 95, "excellence": 95, "glow": 95, "heritage": 95,
            "lagoon": 95, "mythos": 95, "vital": 95}
# Grand Palace у прайсі в SILVER, але менеджер 30.12 виключив його з «до 95» — не відправляємо, доки не уточнено.
# JUVENIL (Happy, New York, Be Creative) — серію Ігор не назвав, цифр немає.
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
