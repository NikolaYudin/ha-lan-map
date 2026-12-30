# Changelog

## 1.0.0 — 2026-12-30

Первый публичный релиз.

- `scanner/lan_scan.py` — TCP/ARP-сканер подсети, история устройств по MAC,
  источники имён (config → SSDP → NetBIOS → HTTP → reverse DNS), публикация
  `sensor.lan_devices`, `sensor.lan_new` и `sensor.lan_<device>` в HA.
- `card/lan-map-card.js` — блок-схема сети (LAN, Zigbee, Bluetooth), адаптивная
  высота (`auto`, `fill`, `100%`, фиксированная), зум и панорамирование.
- `card/lan-list-card.js` — компактный список всех устройств с фильтрами,
  поиском, бейджем «новое» и автоколонками.
- Документация, пример `config.example.json`, `examples/dashboard.yaml` и скриншот `screenshots/desktop.png`.
