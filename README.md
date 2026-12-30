<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0-blue?style=flat-square" alt="Version">
  <img src="https://img.shields.io/github/license/NikolaYudin/ha-lan-map?style=flat-square" alt="License">
  <img src="https://img.shields.io/badge/Home%20Assistant-Lovelace-41BDF5?style=flat-square&logo=homeassistant" alt="HA">
  <img src="https://img.shields.io/badge/Python-3.9%2B-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python">
</p>

<h1 align="center">🗺️ LAN Map</h1>

<p align="center">
  Карта домашней сети для Home Assistant:<br>
  TCP/ARP-сканер подсети и две Lovelace-карты — блок-схема сети и единый список устройств<br>
  <i>LAN · Zigbee · Bluetooth · Matter · без HACS-зависимостей для карт</i>
</p>

<p align="center">
  <img src="screenshots/desktop.png" width="100%">
</p>

Сканер работает без root и raw-сокетов, публикует устройства в Home Assistant
через REST API. Карты не требуют внешних библиотек и используют данные
`device_registry` HA для радиоустройств.

```
├── scanner/
│   ├── lan_scan.py          # сканер и публикация сенсоров в HA
│   └── config.example.json  # пример конфигурации (config.json не коммитится)
├── card/
│   ├── lan-map-card.js      # блок-схема сети
│   └── lan-list-card.js     # список всех устройств
├── examples/
│   └── dashboard.yaml       # пример карточек для дашборда
├── screenshots/
│   └── desktop.png          # скриншот карточек (демо-данные)
├── CHANGELOG.md
├── LICENSE
└── README.md
```

## ✨ Что внутри

- 🌐 **Сканер подсети** — TCP-подключения к списку портов, ARP-таблица, история
  устройств по MAC (`online` / `recent` / `offline`).
- 🏷️ **Определение имён** — вручную (`names` в конфиге), SSDP/UPnP, NetBIOS,
  HTTP/HTTPS (`<title>` / `Server`), reverse DNS. Для каждого имени сохраняется
  источник (`name_source`).
- 🆕 **Новые устройства** — у устройства есть `first_seen`, отдельный сенсор
  `sensor.lan_new` и флаг `announced` для уведомлений без дублей.
- 🗺️ **Карта сети** — иерархическая блок-схема `Интернет → Маршрутизатор → LAN /
  Zigbee / Bluetooth → устройства`, зум, панорамирование, детали по клику,
  адаптивная высота.
- 📋 **Список устройств** — компактная таблица в 1–4 колонки, вкладки
  Все / LAN / Zigbee / Bluetooth / Matter, поиск, бейдж «новое», без дублей
  между сканером и реестром HA.

## 🧩 Требования

- Home Assistant с Lovelace (режим хранения конфигурации — любой).
- Хост для сканера: Linux с `iproute2` (`ip neigh`, `ip route`) и Python 3.9+.
  Root не нужен.
- Сетевой доступ с хоста сканера до Home Assistant по HTTP(S).

## 🚀 Установка сканера

1. Создайте long-lived token в Home Assistant:
   **Профиль → Security → Long-lived access tokens → Create token**.

2. Сохраните токен в файл с правами только для владельца:

   ```bash
   install -d -m 700 ~/.config/lan-map
   umask 077
   cat > ~/.config/lan-map/ha_token   # вставить токен, Ctrl-D
   chmod 600 ~/.config/lan-map/ha_token
   ```

   Токен не кладите в репозиторий, чат и логи.

3. Скопируйте сканер:

   ```bash
   install -d -m 700 ~/.local/share/lan-map
   git clone https://github.com/NikolaYudin/ha-lan-map.git /tmp/ha-lan-map
   cp /tmp/ha-lan-map/scanner/lan_scan.py /tmp/ha-lan-map/scanner/config.example.json ~/.local/share/lan-map/
   cd ~/.local/share/lan-map
   cp config.example.json config.json
   ```

4. Отредактируйте `config.json` под свою сеть: `subnet`, `ha_url`, `token_file`,
   при необходимости — `names` и порты.

5. Проверьте без записи в HA:

   ```bash
   cd ~/.local/share/lan-map
   python3 lan_scan.py --dry-run --once
   ```

6. Первый реальный запуск:

   ```bash
   python3 lan_scan.py --once
   ```

7. Автозапуск через cron (каждые 5 минут) — `crontab -e`:

   ```cron
   */5 * * * * cd ~/.local/share/lan-map && /usr/bin/python3 lan_scan.py --once >> scan.log 2>&1
   ```

   Либо постоянный цикл с интервалом из конфига:

   ```bash
   python3 lan_scan.py --loop
   ```

### 📦 Параметры `config.json`

| Параметр | По умолчанию | Описание |
|---|---|---|
| `subnet` | `192.168.1.0/24` | Подсеть для сканирования (CIDR). |
| `ports` | `[80, 443, 22, 53, 445, 554, 8123, 8006, 1883, 6668]` | TCP-порты для проверки; собираются все открытые из списка. |
| `timeout` | `0.35` | Таймаут TCP-подключения, сек. |
| `concurrency` | `64` | Число параллельных проверок. |
| `interval_seconds` | `300` | Интервал для режима `--loop`. |
| `recent_hours` | `24` | Сколько часов устройство считается `recent` после пропадания. |
| `prune_days` | `30` | Через сколько дней удалять давно не виденные устройства из истории. |
| `ha_url` | `http://192.168.1.10:8123` | Адрес Home Assistant. |
| `token_file` | `~/.config/lan-map/ha_token` | Файл с long-lived token. |
| `entity_prefix` | `lan` | Префикс сенсоров: `sensor.<prefix>_devices`, `sensor.<prefix>_new`, `sensor.<prefix>_<mac>`. |
| `publish_device_entities` | `true` | Публиковать ли отдельный сенсор на каждое устройство. |
| `state_file` | `state.json` | История устройств; путь относительно каталога сканера. |
| `resolve_names` | `true` | Включить определение имён (SSDP/NetBIOS/HTTP/DNS). |
| `ssdp` | `true` | Опрашивать SSDP/UPnP (UDP 1900). |
| `netbios` | `true` | Опрашивать NetBIOS (UDP 137). |
| `http_title` | `true` | Читать `<title>` / `Server` по HTTP(S). |
| `names` | `{}` | Ручная карта `MAC` или `IP` → имя (приоритет выше всех источников). |

Пример `config.json`:

```json
{
  "subnet": "192.168.1.0/24",
  "ha_url": "http://192.168.1.10:8123",
  "token_file": "~/.config/lan-map/ha_token",
  "names": {
    "aa:bb:cc:dd:ee:ff": "Домашний сервер",
    "192.168.1.1": "Роутер"
  }
}
```

Ключ с двоеточиями трактуется как MAC (в нижнем регистре), иначе — как IP.
MAC приоритетнее IP.

Ключи командной строки: `--config PATH`, `--subnet CIDR`, `--once`,
`--loop`, `--interval SEC`, `--dry-run`.

### 📡 Что публикуется в Home Assistant

| Сущность | Состояние | Атрибуты |
|---|---|---|
| `sensor.lan_devices` | число онлайн-устройств | `devices` (словарь по MAC/IP), `online`, `recent`, `offline`, `total`, `named`, `subnet`, `gateway`, `scanned_at`, `duration_seconds` |
| `sensor.lan_new` | число новых устройств с прошлого скана (обычно `0`) | `devices` (список), `names` |
| `sensor.lan_<mac\|ip>` | `online` / `recent` / `offline` | `ip`, `mac`, `name`, `name_source`, `last_seen`, `ports` (публикуется при изменении) |

У каждого устройства в `devices`: `ip`, `mac`, `name`, `name_source`, `status`,
`last_seen`, `first_seen`, `ports`.

## 🎨 Установка карточек

1. Скопируйте файлы карт в `config/www` вашего Home Assistant (рядом с
   `configuration.yaml`):

   ```bash
   cp card/lan-map-card.js card/lan-list-card.js /config/www/
   ```

2. В Home Assistant: **Настройки → Дашборды → ⋮ → Ресурсы → Добавить ресурс**:

   | URL | Тип |
   |---|---|
   | `/local/lan-map-card.js` | JavaScript module |
   | `/local/lan-list-card.js` | JavaScript module |

   Если используете YAML-режим Lovelace:

   ```yaml
   lovelace:
     resources:
       - url: /local/lan-map-card.js
         type: module
       - url: /local/lan-list-card.js
         type: module
   ```

3. После обновления файлов делайте жёсткое обновление браузера
   (`Ctrl+Shift+R`) или меняйте суффикс `?v=N` в URL ресурса — `/local/`
   кэшируется браузером.

## 🗺️ Карточка `custom:lan-map-card` — блок-схема

Схема слева-направо: `Интернет → Маршрутизатор → шины LAN / Zigbee / Bluetooth →
сетка устройств`. Сплошная линия — у устройства видны открытые порты (кабель),
пунктир — порты не найдены (Wi-Fi), пунктир с точками — Zigbee/Bluetooth.
Цветная полоса слева — статус. Легенда — HTML-оверлей. Карта зумится и
панорамируется, клик по устройству показывает IP, MAC, порты и тип связи.

Радиоустройства берутся из реестра устройств HA (`config/device_registry`):
Zigbee (ZHA, Zigbee2MQTT) и Bluetooth/BLE. Показываются только устройства с
хотя бы одной живой сущностью; координаторы и шлюзы Zigbee отфильтровываются;
устройства, уже видимые сканером по MAC, не дублируются.

```yaml
type: custom:lan-map-card
entity: sensor.lan_devices
title: Карта сети
height: auto     # auto — высота по ширине и aspect (по умолчанию, для любого места);
                 # fill — занять высоту контейнера (sections, panel);
                 # 100% — до низа окна (старый режим panel-вида);
                 # 520px / 520 — фиксированная высота
# aspect: 1.9      # пропорции для height: auto и автоподбора рядов схемы
# min_height: 320 # границы для height: auto
# max_height: 720
# grid_rows: 8     # сколько рядов просить у sections-сетки (height: fill)
# nodeWidth: 170
# nodeHeight: 58
# rows: 5          # жёстко задать число рядов схемы
# legend: true     # false — скрыть легенду
# radio: true      # false — не показывать Zigbee/Bluetooth
```

Для вставки в sections-сетку используйте `height: fill` и `grid_options`:

```yaml
type: custom:lan-map-card
entity: sensor.lan_devices
height: fill
aspect: 3
grid_options:
  columns: full
  rows: 9
```

В masonry / `vertical-stack` достаточно `height: auto` или фиксированной высоты
в пикселях.

## 📋 Карточка `custom:lan-list-card` — список устройств

Единый список **всех** устройств: LAN из сканера плюс Zigbee, Bluetooth и Matter
из реестра устройств Home Assistant. Устройства раскладываются в 1–4 колонки по
фактической ширине карточки.

- вкладки-фильтры: Все / LAN / Zigbee / Bluetooth / Matter со счётчиками;
- поиск по имени, IP, MAC и модели;
- устройства, впервые замеченные меньше `new_hours` назад, помечаются зелёным
  бейджем **новое** (по `first_seen` из сканера);
- у LAN-устройства показываются IP, порты и короткий MAC (полный — в подсказке);
- если сканер не определил имя, карточка добирает его из реестра HA по MAC;
- устройства, которые есть и в сканере, и в реестре (по MAC), не дублируются;
- клик по строке открывает сущность в HA, координаторы/шлюзы Zigbee скрыты;
- кнопка `⌃` в шапке сворачивает список.

```yaml
type: custom:lan-list-card
entity: sensor.lan_devices
title: Все устройства сети
show_ports: true
columns: 3      # максимум колонок (1–4), реальное число подбирается по ширине
compact: true   # плотные строки; false — просторный вариант с MAC и временем
radio: true     # false — только LAN, без Zigbee/Bluetooth/Matter
new_hours: 24   # сколько часов помечать устройство как «новое»; 0 — не помечать
```

## 🔔 Уведомление о новом устройстве

Сканер помечает устройство `announced` сразу после публикации, а `sensor.lan_new`
возвращается в `0`, поэтому событие происходит один раз на устройство.
Пример автоматизации с постоянным уведомлением в панели HA:

```yaml
alias: "LAN: новое устройство в сети"
trigger:
  - platform: state
    entity_id: sensor.lan_new
condition:
  - condition: template
    value_template: "{{ trigger.to_state.state | int(0) > 0 }}"
action:
  - service: persistent_notification.create
    data:
      title: "Новое устройство в сети: {{ trigger.to_state.state }}"
      notification_id: lan_new_device
      message: "{{ trigger.to_state.attributes.devices | map(attribute='name') | join(', ') }}"
```

Чтобы добавить push на телефон, допишите второе действие с вашим сервисом
`notify.mobile_app_<имя_устройства>` и тем же текстом.

## 📐 Пример дашборда

Готовый пример — `examples/dashboard.yaml`: секция с картой на всю ширину
(`column_span: 3`, `rows: 9`) и секция со списком устройств.

## ⚠️ Ограничения

- ICMP/ping недоступен без `CAP_NET_RAW`, поэтому устройства, которые не отвечают
  ни на один TCP-порт из `ports` и не видны в ARP, могут не определиться.
- mDNS (UDP 5353) в изолированных контейнерах часто заблокирован — имена
  Apple/Linux-устройств берутся через NetBIOS/HTTP/SSDP/DNS или вручную.
- Рандомные MAC телефонов (private Wi-Fi address) считаются отдельными
  устройствами.
- Сканер не сканирует за пределами указанной подсети и не делает авторизацию в
  сервисах — только проверяет доступность портов и читает баннеры/заголовки.

## 🗑️ Удаление

- Убрать задачу из `crontab -e` (или остановить `--loop`).
- Удалить `~/.local/share/lan-map` и `~/.config/lan-map`.
- В Home Assistant удалить сущности `sensor.lan_*` (или просто оставить, они
  перестанут обновляться), автоматизацию и ресурсы карточек.

## 📄 Лицензия

MIT — см. [LICENSE](LICENSE).
