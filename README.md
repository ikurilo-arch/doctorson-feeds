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
