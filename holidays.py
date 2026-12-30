"""Святкові вихідні складів (дні без відвантаження) → строк відправки для маркетплейсів.
Дані від Ігоря: FDM і Silence — 31.12–4.01; EGLO — 25.12, 31.12, 1.01, 4–5.01; решта брендів — як завжди.
Після свят строк сам повертається до базового (фід перебудовується кожні 3 години)."""
from datetime import date, datetime, timedelta, timezone

OFF = {
    "fdm": {"2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"},
    "silence": {"2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"},
    "eglo": {"2026-12-25", "2026-12-31", "2027-01-01", "2027-01-04", "2027-01-05"},
}


def today_kyiv():
    return (datetime.now(timezone.utc) + timedelta(hours=2)).date()


def dispatch_days(vendor, base=3, today=None):
    """Базовий строк + кількість днів без відвантаження бренду, що потрапляють у вікно відправки."""
    v = (vendor or "").lower()
    off = next((d for k, d in OFF.items() if k in v), None)
    if not off:
        return base
    d0 = today or today_kyiv()
    days, i = base, 0
    while i < days:            # кожен вихідний у вікні подовжує вікно на день
        if (d0 + timedelta(days=i)).isoformat() in off:
            days += 1
        i += 1
    return days


if __name__ == "__main__":
    for t in ("2026-12-29", "2026-12-30", "2026-12-31", "2027-01-03", "2027-01-05", "2027-01-06"):
        d = date.fromisoformat(t)
        print(t, {b: dispatch_days(b, 3, d) for b in ("FDM", "Silence", "EGLO", "EMM")})
