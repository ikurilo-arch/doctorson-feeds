# doctorson-feeds

Виправлені фіди маркетплейсів для doctorson.com.ua. Оновлюються автоматично кожні 3 години.

- Rozetka: `https://ikurilo-arch.github.io/doctorson-feeds/rozetka_uk.xml`
- Monomarket (ціни й залишки, JSON): `https://ikurilo-arch.github.io/doctorson-feeds/monomarket_offers.json`

Що виправляється у фіді Rozetka: усі ціни в гривнях, ціна = акційна ціна, `price_old` = основна
(ціни беруться з фіду Prom, який MiruMir формує правильно).

## Фіди (оновлюються кожні 3 години)

| Майданчик | Посилання | Що всередині |
|---|---|---|
| Rozetka | https://ikurilo-arch.github.io/doctorson-feeds/rozetka_uk.xml | лише товари в наявності, ціни в грн з акцією |
| Prom | https://ikurilo-arch.github.io/doctorson-feeds/prom_uk.xml | лише товари в наявності |
| Monomarket — товари | https://ikurilo-arch.github.io/doctorson-feeds/monomarket_catalog.xml | каталог сайту з виправленими габаритами й назвами |
| Monomarket — ціни | https://ikurilo-arch.github.io/doctorson-feeds/monomarket_offers.json | ціни/залишки, в наявності — лише наявне |

## DoctorDeco (doctordeco.com.ua)

З 21.12.2026 товари DoctorDeco також додаються до фідів Rozetka і Prom doctorson (один магазин): id з префіксом «D», категорії +100000.
Окремі фіди лише DoctorDeco:

Збираються з фіду Rozetka сайту (товари, фото, залишки) і фіду Google сайту (ціни в грн з акціями).
Лише товари в наявності. Сайт оновлює свої фіди раз на добу (~13:00), наші — кожні 3 години (той самий workflow rozetka.yml).

| Майданчик | Посилання |
|---|---|
| Rozetka | https://ikurilo-arch.github.io/doctorson-feeds/deco/rozetka_uk.xml |
| Prom | https://ikurilo-arch.github.io/doctorson-feeds/deco/prom_uk.xml |
| Monomarket DoctorDeco — товари | https://ikurilo-arch.github.io/doctorson-feeds/deco/monomarket_catalog.xml |
| Monomarket DoctorDeco — ціни | https://ikurilo-arch.github.io/doctorson-feeds/deco/monomarket_offers.json |

Monomarket DoctorDeco: каталог сайту + усі інші товари в наявності (Ideal Lux, EGLO…), дописані характеристики — у `EXTRA_TAGS` у build_deco_mono.py.
