/*
 * LAN Map Card — блок-схема домашней сети: LAN + Zigbee + Bluetooth.
 * type: custom:lan-map-card
 * entity: sensor.lan_devices
 *
 * Источники:
 *   - sensor.lan_devices        — IP-устройства из ARP-сканера (кабель / Wi-Fi)
 *   - config/device_registry    — Zigbee (ZHA, Zigbee2MQTT) и Bluetooth (BLE) устройства из HA
 *
 * Схема: Интернет → Маршрутизатор → шины LAN / Zigbee / Bluetooth → устройства
 *
 * Установка: Settings → Dashboards → Resources → Add → JavaScript module
 *   скопировать содержимое этого файла в config/www/lan-map-card.js
 *
 * Опции:
 *   entity     — сенсор сканера (по умолчанию sensor.lan_devices)
 *   title      — заголовок карточки
 *   rows       — принудительно задать число рядов схемы (по умолчанию подбирается под пропорции)
 *   aspect     — целевое соотношение ширина/высота схемы (по умолчанию 1.9)
 *   height     — auto (по ширине и aspect) | fill (высота контейнера) |
 *                100% (до низа окна, старый panel-режим) | 520px | 520
 *   min_height — минимум для height: auto (по умолчанию 320)
 *   max_height — максимум для height: auto (по умолчанию 720)
 *   grid_rows  — сколько рядов просить у sections-сетки (по умолчанию 8)
 *   legend     — показывать легенду (по умолчанию true)
 *   radio      — показывать Zigbee/Bluetooth из HA (по умолчанию true)
 */

const LAN_STATUS = {
  online:  { color: "#43a047", label: "онлайн",  rank: 0 },
  recent:  { color: "#fb8c00", label: "недавно", rank: 1 },
  offline: { color: "#e53935", label: "офлайн",  rank: 2 },
  unknown: { color: "#9e9e9e", label: "неизвестно", rank: 3 },
};

const SEGMENTS = {
  lan:    { label: "LAN / Ethernet", cls: "lan" },
  zigbee: { label: "Zigbee",         cls: "radio" },
  ble:    { label: "Bluetooth",      cls: "radio" },
  matter: { label: "Matter / Thread", cls: "radio" },
};

const LINK_LABEL = {
  lan: "LAN / Ethernet",
  zigbee: "Zigbee (радио)",
  ble: "Bluetooth (радио)",
  matter: "Matter / Thread (радио)",
};

/* Иконки 24×24 — нарисованы примитивами, чтобы не зависеть от внешних шрифтов */
const LAN_ICONS = {
  globe: `
    <circle cx="12" cy="12" r="8.2"/>
    <ellipse cx="12" cy="12" rx="3.6" ry="8.2"/>
    <line x1="3.8" y1="12" x2="20.2" y2="12"/>
    <line x1="5.2" y1="7.6" x2="18.8" y2="7.6"/>
    <line x1="5.2" y1="16.4" x2="18.8" y2="16.4"/>`,
  router: `
    <rect x="3.2" y="13.4" width="17.6" height="6.4" rx="1.8"/>
    <line x1="7.6" y1="13.4" x2="5.4" y2="7.4"/>
    <line x1="16.4" y1="13.4" x2="18.6" y2="7.4"/>
    <circle cx="7.2" cy="16.6" r="1"/>
    <circle cx="11" cy="16.6" r="1"/>
    <circle cx="14.8" cy="16.6" r="1"/>
    <circle cx="18.4" cy="16.6" r="1"/>`,
  switch: `
    <rect x="2.6" y="9.2" width="18.8" height="7.2" rx="1.8"/>
    <rect x="5.4" y="11.4" width="2.6" height="2.6" rx="0.5"/>
    <rect x="9.4" y="11.4" width="2.6" height="2.6" rx="0.5"/>
    <rect x="13.4" y="11.4" width="2.6" height="2.6" rx="0.5"/>
    <rect x="17.2" y="11.4" width="1.6" height="2.6" rx="0.5"/>`,
  server: `
    <rect x="6.2" y="2.8" width="11.6" height="18.4" rx="1.6"/>
    <line x1="9" y1="6.6" x2="15" y2="6.6"/>
    <line x1="9" y1="9.8" x2="15" y2="9.8"/>
    <line x1="9" y1="13" x2="15" y2="13"/>
    <circle cx="15" cy="17.4" r="1"/>`,
  pc: `
    <rect x="2.8" y="4.2" width="18.4" height="12" rx="1.6"/>
    <line x1="8.4" y1="20.2" x2="15.6" y2="20.2"/>
    <line x1="12" y1="16.2" x2="12" y2="20.2"/>
    <line x1="6" y1="13" x2="11" y2="13"/>`,
  printer: `
    <rect x="6" y="2.8" width="12" height="5.6" rx="0.8"/>
    <rect x="2.8" y="9" width="18.4" height="8" rx="1.6"/>
    <rect x="6.6" y="14.6" width="10.8" height="6.6" rx="0.8"/>
    <circle cx="17.6" cy="11.6" r="0.9"/>`,
  camera: `
    <rect x="2.8" y="7" width="13" height="10" rx="2"/>
    <path d="M15.8 11.2 L21.2 8.4 L21.2 15.6 L15.8 12.8 Z"/>
    <circle cx="8" cy="12" r="2"/>`,
  phone: `
    <rect x="7" y="2.6" width="10" height="18.8" rx="2.4"/>
    <line x1="10.6" y1="18.6" x2="13.4" y2="18.6"/>
    <line x1="7" y1="5.6" x2="17" y2="5.6"/>`,
  wifi: `
    <path d="M3.6 9.2a13 13 0 0 1 16.8 0"/>
    <path d="M6.6 12.6a8.6 8.6 0 0 1 10.8 0"/>
    <path d="M9.6 16a4.2 4.2 0 0 1 4.8 0"/>
    <circle cx="12" cy="19" r="1.1"/>`,
  iot: `
    <rect x="4.4" y="4.4" width="15.2" height="15.2" rx="2.2"/>
    <circle cx="12" cy="12" r="3.2"/>
    <line x1="12" y1="1.8" x2="12" y2="4.4"/>
    <line x1="12" y1="19.6" x2="12" y2="22.2"/>`,
  tv: `
    <rect x="2.8" y="4.2" width="18.4" height="12.4" rx="1.6"/>
    <line x1="8" y1="20.2" x2="16" y2="20.2"/>
    <line x1="17.6" y1="6" x2="14.4" y2="14.8"/>`,
  zigbee: `
    <path d="M12 2.6 L20.2 7.3 V16.7 L12 21.4 L3.8 16.7 V7.3 Z"/>
    <circle cx="12" cy="12" r="2.6"/>`,
  bluetooth: `
    <path d="M8 7 L16.4 16.4 L12 20.8 V3.2 L16.4 7.6 L8 17"/>`,
};

const LAN_ICON_COLOR = "#3a4a5c";

const normMac = (value) => String(value || "").toLowerCase().replace(/[^0-9a-f]/g, "");

const truncate = (value, max) =>
  (value && value.length > max ? value.slice(0, max - 1) + "…" : value || "");

const esc = (value) =>
  String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

class LanMapCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._view = { x: 0, y: 0, k: 1 };
    this._selected = null;
    this._lastStamp = null;
    this._registry = null;
    this._registryLoading = false;
    this._registryAt = 0;
  }

  static getStubConfig() {
    return { entity: "sensor.lan_devices" };
  }

  setConfig(config) {
    this._config = {
      entity: "sensor.lan_devices",
      title: "Карта сети",
      device_entity_prefix: "sensor.lan_",
      nodeWidth: 170,
      nodeHeight: 58,
      rows: null,
      aspect: 1.9,
      legend: true,
      radio: true,
      // auto   — высота по ширине и aspect (для masonry, vertical-stack)
      // fill   — занять высоту контейнера (sections, panel)
      // 100%   — до низа окна (старый режим panel-вида)
      // 520px / 520 — фиксированная высота
      height: "auto",
      min_height: 320,
      max_height: 720,
      grid_rows: null,
      ...config,
    };
    // совместимость со старыми ключами конфига
    if (config && config.show_legend !== undefined && config.legend === undefined) {
      this._config.legend = config.show_legend;
    }
    this._lastStamp = null;
    this._boxAspect = null;
    this._lastFitAspect = null;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const state = hass.states[this._config?.entity];
    const stamp = state ? `${state.last_updated}:${Object.keys(hass.states).length}` : null;
    const vh = (typeof window !== "undefined" && window.innerHeight) || 0;
    const vhChanged = vh > 0 && this._vh > 0 && Math.abs(vh - this._vh) > 12;
    if (this._config?.radio !== false && !this._registry && !this._registryLoading) {
      this._loadRegistry();
    } else if (this._registry && Date.now() - this._registryAt > 600000 && !this._registryLoading) {
      this._loadRegistry();
    }
    if (stamp !== this._lastStamp || vhChanged) {
      this._lastStamp = stamp;
      this._render();
    }
  }

  async _loadRegistry() {
    if (!this._hass?.callWS) return;
    this._registryLoading = true;
    try {
      const [devices, entities] = await Promise.all([
        this._hass.callWS({ type: "config/device_registry/list" }),
        this._hass.callWS({ type: "config/entity_registry/list" }),
      ]);
      this._registry = { devices: devices || [], entities: entities || [] };
      this._registryAt = Date.now();
      this._render();
    } catch (err) {
      this._registryError = String((err && err.message) || err);
    } finally {
      this._registryLoading = false;
    }
  }

  getCardSize() {
    return 12;
  }

  connectedCallback() {
    if (!this._config) return;
    // первый рендер был до вставки в DOM — уточняем высоту после раскладки
    this._vh = 0;
    this._scheduleRender();
    this._onResize = () => this._scheduleRender();
    if (typeof window !== "undefined") {
      window.addEventListener("resize", this._onResize);
      if (window.visualViewport) window.visualViewport.addEventListener("resize", this._onResize);
    }
    // сторож: раз в секунду сверяем низ карточки с низом окна (только режим 100%)
    if (this._watch) clearInterval(this._watch);
    this._watch = this._config.height === "100%"
      ? setInterval(() => this._fitViewport(), 1000)
      : null;
  }

  _scheduleRender() {
    if (typeof requestAnimationFrame === "undefined") return;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      this._render();
    });
  }

  disconnectedCallback() {
    if (this._ro) this._ro.disconnect();
    if (typeof window !== "undefined" && this._onResize) {
      window.removeEventListener("resize", this._onResize);
      if (window.visualViewport) window.visualViewport.removeEventListener("resize", this._onResize);
    }
    if (this._watch) clearInterval(this._watch);
    this._watch = null;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
  }

  getGridOptions() {
    const rows = Number(this._config?.grid_rows) || this._gridRows();
    return { columns: 12, rows, min_rows: 4 };
  }

  /* Сколько рядов сетки sections нужно карточке при её текущей высоте */
  _gridRows() {
    const h = this._config?.height;
    let px = 0;
    if (typeof h === "number") px = h;
    else if (typeof h === "string" && /^\d+(\.\d+)?px$/.test(h)) px = parseFloat(h);
    if (!px) return 8;
    return Math.max(4, Math.min(14, Math.round((px + 80) / 64)));
  }

  _data() {
    const state = this._hass?.states?.[this._config?.entity];
    if (!state) return { missing: true, devices: [], attrs: {}, count: 0 };
    const attrs = state.attributes || {};
    const raw = attrs.devices || {};
    const devices = Object.entries(raw).map(([key, dev]) => ({
      key,
      ip: dev.ip || "",
      mac: dev.mac || "",
      name: dev.name || "",
      status: LAN_STATUS[dev.status] ? dev.status : "unknown",
      last_seen: dev.last_seen || "",
      ports: Array.isArray(dev.ports) ? dev.ports : [],
      link: "lan",
    }));
    devices.sort(
      (a, b) =>
        LAN_STATUS[a.status].rank - LAN_STATUS[b.status].rank ||
        (a.name || a.ip).localeCompare(b.name || b.ip),
    );
    return { missing: false, devices, attrs, count: Number(state.state) || devices.length };
  }

  /* Радиоустройства из реестра HA: Zigbee (ZHA / Zigbee2MQTT) и Bluetooth */
  _linkOf(dev) {
    const pairs = [...(dev.identifiers || []), ...(dev.connections || [])];
    for (const pair of pairs) {
      const dom = String(pair[0] || "").toLowerCase();
      const val = String(pair[1] || "").toLowerCase();
      if (dom === "zha") return "zigbee";
      if (dom === "mqtt" && val.startsWith("zigbee2mqtt")) {
        if (val.includes("bridge")) return null;
        return "zigbee";
      }
      if (dom === "bluetooth" || dom === "bluetooth_le" || dom === "xiaomi_ble") return "ble";
      if (dom === "matter" || dom === "thread") return "matter";
    }
    return null;
  }

  _deviceMac(dev) {
    for (const conn of dev.connections || []) {
      const type = String(conn[0] || "").toLowerCase();
      if (type === "mac" || type === "bluetooth") return String(conn[1] || "");
    }
    for (const pair of dev.identifiers || []) {
      const dom = String(pair[0] || "").toLowerCase();
      if (dom === "bluetooth" && /^[0-9a-f:]{17}$/i.test(String(pair[1] || ""))) return pair[1];
    }
    return "";
  }

  _radioDevices(scanned) {
    if (this._config.radio === false || !this._registry) return [];
    const ents = new Map();
    for (const e of this._registry.entities) {
      if (!e.device_id || e.disabled_by) continue;
      if (!ents.has(e.device_id)) ents.set(e.device_id, []);
      ents.get(e.device_id).push(e.entity_id);
    }
    const out = [];
    for (const dev of this._registry.devices) {
      if (dev.disabled_by) continue;
      const link = this._linkOf(dev);
      if (!link) continue;
      // координатор/шлюз Zigbee — не конечное устройство
      const label = `${dev.name_by_user || ""} ${dev.name || ""} ${dev.model || ""} ${dev.manufacturer || ""}`.toLowerCase();
      if (/bridge|coordinator|координатор|шлюз zigbee/.test(label)) continue;
      const ids = (ents.get(dev.id) || []).filter((id) => this._hass.states[id]);
      if (!ids.length) continue;
      const mac = this._deviceMac(dev);
      if (mac && scanned.has(normMac(mac))) continue;
      const alive = ids.filter((id) => {
        const st = this._hass.states[id].state;
        return st !== "unavailable" && st !== "unknown";
      }).length;
      out.push({
        key: "dev:" + dev.id,
        name: dev.name_by_user || dev.name || dev.model || "устройство",
        sub: dev.model || dev.manufacturer || "",
        status: alive ? "online" : "offline",
        link,
        icon: link === "zigbee" ? "zigbee" : link === "matter" ? "iot" : "bluetooth",
        ip: "",
        mac: mac || "",
        ports: [],
        last_seen: "",
        entity: ids[0],
      });
    }
    out.sort(
      (a, b) =>
        LAN_STATUS[a.status].rank - LAN_STATUS[b.status].rank ||
        a.name.localeCompare(b.name),
    );
    return out;
  }

  _slug(key) {
    return String(key).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  }

  /* Тип иконки по имени / портам — грубая эвристика, но стабильная */
  _iconKind(dev) {
    if (!dev) return "pc";
    const n = (dev.name || "").toLowerCase();
    const ports = dev.ports || [];
    if (/printer|принтер|мфу|print/.test(n)) return "printer";
    if (/camera|cam|камер|видеонаблюд|nvr|hikvision|dahua/.test(n)) return "camera";
    if (/nas|synology|qnap|server|сервер|хранилищ|proxmox/.test(n)) return "server";
    if (/router|маршрут|gateway|iskratel|mikrotik|keenetic/.test(n)) return "router";
    if (/phone|iphone|смартфон|pixel|galaxy|redmi/.test(n)) return "phone";
    if (/tv|телевизор|приставк|android tv|box/.test(n)) return "tv";
    if (/esp|tuya|xiaomi|sensor|датчик|лампа|light|умн|iot|plug|розетк/.test(n)) return "iot";
    if (/ap|access point|точка доступа|unifi/.test(n)) return "wifi";
    if (ports.includes(445) || ports.includes(22) || ports.includes(8123) || ports.includes(8006))
      return "server";
    if (ports.length === 0) return "wifi";
    return "pc";
  }

  /*
   * Раскладка: вертикальный стек сегментов (LAN, Zigbee, Bluetooth).
   * Внутри сегмента — сетка устройств: ряды сверху вниз, столбцы вправо.
   */
  _geometry(segments, rows) {
    const nw = this._config.nodeWidth || 170;
    const nh = this._config.nodeHeight || 58;
    const pad = 30;
    const colGap = 38;
    const rowGap = 14;
    const pitch = nh + rowGap;
    const busGap = 44;   // от шины сегмента до первого ряда
    const segGap = 62;   // между сегментами

    const x0 = pad;
    const x1 = pad + nw + 82;
    const x2 = x1 + nw + 96;
    const spineX = x1 + nw + 34;

    let cursor = 34;
    const placedSegs = [];
    for (const seg of segments) {
      if (!seg.devices.length) continue;
      const count = seg.devices.length;
      const r = Math.min(rows, Math.max(1, count));
      const cols = Math.max(1, Math.ceil(count / r));
      const busY = cursor;
      const gridTop = busY + busGap;
      const gridH = r * pitch - rowGap;
      placedSegs.push({ ...seg, busY, gridTop, gridH, rows: r, cols });
      cursor = gridTop + gridH + segGap;
    }

    const last = placedSegs[placedSegs.length - 1];
    const H = (last ? last.gridTop + last.gridH : 120) + 30;
    const maxCols = Math.max(1, ...placedSegs.map((s) => s.cols));
    const W = x2 + maxCols * (nw + colGap) - colGap + pad;

    const placed = [];
    for (const seg of placedSegs) {
      seg.devices.forEach((d, i) => {
        const col = Math.floor(i / seg.rows);
        const row = i % seg.rows;
        placed.push({
          ...d,
          seg: seg.key,
          cls: seg.cls,
          x: x2 + col * (nw + colGap),
          y: seg.gridTop + row * pitch,
        });
      });
    }

    const top = placedSegs.length ? placedSegs[0].gridTop : 120;
    const bottom = placedSegs.length ? last.gridTop + last.gridH : 160;
    const cyR = (top + bottom) / 2;

    return { nw, nh, pad, x0, x1, x2, spineX, busGap, W, H, placedSegs, placed, maxCols, cyR, colGap };
  }

  _autoRows(segments) {
    if (this._config.rows) return Number(this._config.rows);
    const target = this._boxAspect || Number(this._config.aspect) || 1.9;
    const maxDevices = Math.max(2, ...segments.map((s) => s.devices.length));
    const maxRows = Math.min(14, maxDevices);
    let best = { rows: Math.min(5, maxRows), score: Infinity };
    for (let r = 2; r <= maxRows; r += 1) {
      const g = this._geometry(segments, r);
      const score = Math.abs(g.W / g.H - target);
      if (score < best.score - 0.001) best = { rows: r, score };
    }
    return best.rows;
  }

  /* Подгонка числа рядов под реальные пропорции карточки */
  _fit() {
    const el = this.shadowRoot.querySelector(".mapwrap");
    if (!el || this._config.rows || typeof ResizeObserver === "undefined") return;
    if (!this._ro) this._ro = new ResizeObserver(() => this._measureFit());
    this._ro.disconnect();
    this._ro.observe(el);
  }

  _measureFit() {
    const el = this.shadowRoot.querySelector(".mapwrap");
    if (!el) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) return;
    const aspect = w / h;
    if (this._lastFitAspect && Math.abs(aspect - this._lastFitAspect) < 0.1) return;
    this._lastFitAspect = aspect;
    this._boxAspect = aspect;
    this._render();
  }

  /* Коэффициент CSS-зума (например, глобальный zoom: .9 на широких экранах) */
  _zoomFactor() {
    const h = this.offsetHeight;
    const r = this.getBoundingClientRect().height;
    if (h > 0 && r > 0) {
      const z = r / h;
      if (z > 0.4 && z < 2.5) return z;
    }
    return 1;
  }

  /* Высота полотна «на весь экран»: всё, что осталось до низа окна */
  _availableHeight() {
    if (typeof window === "undefined" || !window.innerHeight) return 640;
    const z = this._zoomFactor();
    const head = this.shadowRoot.querySelector(".head");
    const top = this.getBoundingClientRect().top;
    const headH = head ? head.getBoundingClientRect().height : 0;
    const safeTop = top > 0 ? top : 0;
    const visual = window.innerHeight - safeTop - headH - 8;
    return Math.max(320, Math.round(visual / z));
  }

  _mapHeight() {
    const h = this._config.height;
    if (h === "fill") return "100%";
    if (!h || h === "auto") {
      const aspect = Math.max(0.8, Number(this._config.aspect) || 1.9);
      const wrap = this.shadowRoot?.querySelector(".mapwrap");
      const width = (wrap && wrap.clientWidth) || this.clientWidth || 0;
      if (!width) return "420px";
      const min = Number(this._config.min_height) || 320;
      const max = Math.max(min, Number(this._config.max_height) || 720);
      return Math.round(Math.min(max, Math.max(min, width / aspect))) + "px";
    }
    if (h === "100%") return this._availableHeight() + "px";
    return typeof h === "number" ? h + "px" : h;
  }

  /* Подгоняем полотно так, чтобы низ карточки совпал с низом окна (режим 100%) */
  _fitViewport() {
    const h = this._config.height;
    if (h !== "100%") return;
    const wrap = this.shadowRoot.querySelector(".mapwrap");
    if (!wrap || typeof window === "undefined") return;
    const z = this._zoomFactor();
    const maxLayout = Math.round(window.innerHeight / z);
    for (let i = 0; i < 3; i += 1) {
      const cur = Math.round(wrap.getBoundingClientRect().height / z);
      const delta = Math.round(
        (this.getBoundingClientRect().bottom - (window.innerHeight - 8)) / z,
      );
      if (Math.abs(delta) < 2) return;
      const next = Math.min(maxLayout, Math.max(320, cur - delta));
      if (next === cur) return;
      wrap.style.height = next + "px";
    }
  }

  _render() {
    if (!this._config) return;
    this._vh = (typeof window !== "undefined" && window.innerHeight) || 0;
    const { missing, devices, attrs, count } = this._data();
    const counts = { online: 0, recent: 0, offline: 0, unknown: 0 };
    for (const dev of devices) counts[dev.status] += 1;

    const root = this.shadowRoot;
    if (missing) {
      root.innerHTML = `
        <ha-card>
          <div class="empty">
            <b>Нет данных сканера</b>
            <div>Сущность <code>${esc(this._config.entity)}</code> не найдена.
            Проверь, что служба сканирования запущена, или укажи другую сущность в конфиге карты.</div>
          </div>
        </ha-card>
        <style>${this._css()}</style>`;
      return;
    }

    const gateway = devices.find(
      (d) =>
        (attrs.gateway && d.ip === attrs.gateway) ||
        /router|маршрут|iskratel|gateway/i.test(d.name || ""),
    );
    const leaves = devices.filter((d) => d !== gateway);

    const scanned = new Set();
    for (const d of devices) if (d.mac) scanned.add(normMac(d.mac));
    const radio = this._radioDevices(scanned);
    const zigbee = radio.filter((d) => d.link === "zigbee");
    const ble = radio.filter((d) => d.link === "ble");
    const matter = radio.filter((d) => d.link === "matter");

    const segments = [];
    if (leaves.length) segments.push({ key: "lan", cls: "lan", label: SEGMENTS.lan.label, devices: leaves });
    if (zigbee.length) segments.push({ key: "zigbee", cls: "radio", label: SEGMENTS.zigbee.label, devices: zigbee });
    if (ble.length) segments.push({ key: "ble", cls: "radio", label: SEGMENTS.ble.label, devices: ble });
    if (matter.length) segments.push({ key: "matter", cls: "radio", label: SEGMENTS.matter.label, devices: matter });
    if (!segments.length) segments.push({ key: "lan", cls: "lan", label: SEGMENTS.lan.label, devices: [] });

    const rows = this._autoRows(segments);
    const G = this._geometry(segments, rows);
    const { nw, nh, x0, x1, x2, spineX, W, H, placedSegs, placed, cyR, colGap } = G;
    this._vbW = W;
    this._vbH = H;

    const hub = gateway
      ? { ...gateway }
      : {
          key: "__hub__",
          ip: attrs.gateway || "",
          mac: "",
          name: "Маршрутизатор",
          status: "online",
          ports: [],
          last_seen: "",
        };

    const statusOf = (s) => LAN_STATUS[s] || LAN_STATUS.unknown;

    let uid = 0;
    const node = ({ key, x, y, title, sub, icon, status, kind }) => {
      const st = statusOf(status);
      const iconSize = 32;
      const iconX = 11;
      const iconY = (nh - iconSize) / 2;
      const textX = iconX + iconSize + 9;
      const maxChars = Math.max(8, Math.floor((nw - textX - 12) / 6.4));
      const maxSub = Math.max(8, Math.floor((nw - textX - 12) / 5.9));
      const clipId = "lanclip" + uid++;
      return `
        <g class="node ${kind}${this._selected === key ? " selected" : ""}" data-key="${esc(key)}"
           transform="translate(${x},${y})" tabindex="0" role="button">
          <title>${esc(title)}${sub ? " · " + esc(sub) : ""}</title>
          <rect x="0" y="0" width="${nw}" height="${nh}" rx="11" fill="url(#lanNodeGrad)"
                stroke="#41505f" stroke-width="1.5"/>
          <rect x="4.2" y="4.2" width="${nw - 8.4}" height="${nh - 8.4}" rx="7.5"
                fill="none" stroke="#b9c8d8" stroke-width="1"/>
          <rect x="1.1" y="10" width="4" height="${nh - 20}" rx="2" fill="${st.color}"/>
          <rect x="${iconX}" y="${iconY}" width="${iconSize}" height="${iconSize}" rx="7"
                fill="#f7fbff" stroke="#c6d5e4" stroke-width="1"/>
          <g transform="translate(${iconX + 4},${iconY + 4}) scale(${(iconSize - 8) / 24})"
             fill="none" stroke="${LAN_ICON_COLOR}" stroke-width="1.35"
             stroke-linecap="round" stroke-linejoin="round">${LAN_ICONS[icon] || LAN_ICONS.pc}</g>
          <clipPath id="${clipId}">
            <rect x="${textX - 2}" y="5" width="${nw - textX - 6}" height="${nh - 10}" rx="4"/>
          </clipPath>
          <g clip-path="url(#${clipId})">
            <text x="${textX}" y="${nh / 2 - 2}" font-size="12" font-weight="600"
                  fill="#1f2a37">${esc(truncate(title, maxChars))}</text>
            <text x="${textX}" y="${nh / 2 + 13}" font-size="10.5" fill="#5b6876">${esc(truncate(sub, maxSub))}</text>
          </g>
        </g>`;
    };

    const label = (x, y, text, anchor = "start") =>
      `<text class="elabel" x="${x}" y="${y}" text-anchor="${anchor}">${esc(text)}</text>`;

    // Интернет → Маршрутизатор
    const edgeWan =
      `<path d="M ${x0 + nw} ${cyR} H ${x1 - 2}" class="link" marker-end="url(#lanArrow)"/>` +
      label((x0 + nw + x1) / 2, cyR - 9, "WAN", "middle");

    // Маршрутизатор → вертикальный стояк → шина каждого сегмента
    const busYs = placedSegs.map((s) => s.busY);
    const spineTop = Math.min(...busYs, cyR);
    const spineBottom = Math.max(...busYs, cyR);
    const railX = (col) => x2 + col * (nw + colGap) - colGap / 2;

    let edges =
      `<path d="M ${x1 + nw} ${cyR} H ${spineX} V ${spineTop}" class="link"/>` +
      `<path d="M ${spineX} ${cyR} V ${spineBottom}" class="link"/>`;

    const segBuses = [];
    for (const seg of placedSegs) {
      const lastRail = railX(seg.cols - 1);
      segBuses.push(
        `<path d="M ${spineX} ${seg.busY} H ${lastRail}" class="link ${seg.cls}"/>` +
          label(spineX + 10, seg.busY - 8, seg.label),
      );
      const segDevs = placed.filter((d) => d.seg === seg.key);
      for (let c = 0; c < seg.cols; c += 1) {
        const items = segDevs.filter((_, i) => Math.floor(i / seg.rows) === c);
        if (!items.length) continue;
        const rx = railX(c);
        const ys = items.map((d) => d.y + nh / 2);
        segBuses.push(`<path d="M ${rx} ${seg.busY} V ${Math.max(...ys)}" class="link ${seg.cls}"/>`);
        segBuses.push(
          items
            .map((d) => {
              const radio = seg.cls === "radio";
              const wired = (d.ports || []).length > 0;
              const cls = radio ? "radio" : wired ? "wire" : "wl";
              return `<path d="M ${rx} ${d.y + nh / 2} H ${d.x - 2}" class="link ${cls}"
                        marker-end="url(#lanArrow)"/>`;
            })
            .join(""),
        );
      }
    }
    edges += segBuses.join("");

    const devNodes = placed
      .map((d) => {
        const isRadio = d.seg !== "lan";
        const title = d.name || d.ip || d.mac || "устройство";
        const sub = isRadio
          ? truncate(d.sub || d.mac || "", 26)
          : d.name
            ? d.ip || d.mac || ""
            : d.mac || "имя не определено";
        return node({
          key: d.key,
          x: d.x,
          y: d.y,
          title,
          sub,
          icon: isRadio ? d.icon : this._iconKind(d),
          status: d.status,
          kind: "leaf",
        });
      })
      .join("");

    const rootNodes =
      node({
        key: "__wan__",
        x: x0,
        y: cyR - nh / 2,
        title: "Интернет (ISP)",
        sub: attrs.subnet || "провайдер",
        icon: "globe",
        status: "online",
        kind: "root",
      }) +
      node({
        key: "__hub__",
        x: x1,
        y: cyR - nh / 2,
        title: hub.name || "Маршрутизатор",
        sub: hub.ip || "шлюз",
        icon: "router",
        status: hub.status,
        kind: "hub",
      });

    // Легенда — HTML-оверлей поверх карты: не масштабируется, не двигается
    const legend = this._config.legend === false ? "" : `
      <div class="legend">
        <div class="legend-t">Условные обозначения</div>
        <div class="lrow"><i class="ln wired"></i>кабель Ethernet (порты видны)</div>
        <div class="lrow"><i class="ln wifi"></i>Wi-Fi (порты не видны)</div>
        <div class="lrow"><i class="ln radio"></i>Zigbee / Bluetooth (радио)</div>
      </div>`;

    const all = [...devices, ...radio];
    const sel = this._selected && !this._selected.startsWith("__")
      ? all.find((d) => d.key === this._selected)
      : null;
    const selEntity = sel
      ? sel.entity || this._config.device_entity_prefix + this._slug(sel.key)
      : null;
    const selHasEntity = selEntity && this._hass?.states?.[selEntity];
    const stSel = sel ? statusOf(sel.status) : null;
    const details = sel
      ? `
      <div class="details">
        <div class="details-head">
          <span class="chip"><span class="d" style="background:${stSel.color}"></span>${stSel.label}</span>
          <b>${esc(sel.name || sel.ip || sel.mac || sel.key)}</b>
          <button class="close" data-close aria-label="Закрыть">×</button>
        </div>
        <div class="details-grid">
          ${sel.ip ? `<span>IP</span><code>${esc(sel.ip)}</code>` : ""}
          ${sel.mac ? `<span>${sel.link === "ble" ? "MAC" : "MAC"}</span><span>${esc(sel.mac)}</span>` : ""}
          ${sel.sub && sel.link !== "lan" ? `<span>Модель</span><span>${esc(sel.sub)}</span>` : ""}
          ${sel.link !== "lan" ? `<span>Связь</span><span>${esc(LINK_LABEL[sel.link] || "радио")}</span>` : ""}
          ${sel.ports?.length ? `<span>Порты</span><code>${esc(sel.ports.join(", "))}</code>` : ""}
          ${sel.last_seen ? `<span>Виден</span><span>${esc(sel.last_seen.replace("T", " ").slice(0, 19))}</span>` : ""}
          <span>Ключ</span><code>${esc(sel.key)}</code>
        </div>
        ${selHasEntity ? `<button class="more" data-more="${esc(selEntity)}">Открыть в Home Assistant</button>` : ""}
      </div>`
      : "";

    const fill = this._config.height === "fill";
    root.innerHTML = `
      <ha-card${fill ? ' class="fill"' : ""}>
        <div class="head">
          <div class="title">${esc(this._config.title)}</div>
          <div class="chips">
            <span class="chip"><span class="d" style="background:${LAN_STATUS.online.color}"></span>${counts.online}</span>
            <span class="chip"><span class="d" style="background:${LAN_STATUS.recent.color}"></span>${counts.recent}</span>
            <span class="chip"><span class="d" style="background:${LAN_STATUS.offline.color}"></span>${counts.offline}</span>
            <span class="chip total">LAN ${count || devices.length}</span>
            ${radio.length ? `<span class="chip total">радио ${radio.length}</span>` : ""}
          </div>
        </div>
        <div class="mapwrap${fill ? " fill" : ""}"${fill ? "" : ` style="height:${esc(this._mapHeight())}"`}>
          ${legend}
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet"
               role="img" aria-label="Блок-схема сети: LAN, Zigbee, Bluetooth">
            <defs>
              <linearGradient id="lanNodeGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#f6fafe"/>
                <stop offset="100%" stop-color="#dae6f4"/>
              </linearGradient>
              <marker id="lanArrow" markerWidth="8" markerHeight="8" refX="7" refY="2.6"
                      orient="auto" markerUnits="userSpaceOnUse">
                <path d="M0,0 L7,2.6 L0,5.2 Z" fill="#5b6773"/>
              </marker>
            </defs>
            <g class="scene" transform="translate(${this._view.x} ${this._view.y}) scale(${this._view.k})">
              ${edgeWan}
              ${edges}
              ${rootNodes}
              ${devNodes}
            </g>
          </svg>
          <div class="zoom">
            <button data-zoom="in" aria-label="Приблизить">+</button>
            <button data-zoom="out" aria-label="Отдалить">−</button>
            <button data-zoom="reset" aria-label="Сбросить">⟲</button>
          </div>
          <div class="hint">${attrs.scanned_at ? "скан: " + esc(attrs.scanned_at.replace("T", " ").slice(0, 19)) : ""}${attrs.subnet ? " · " + esc(attrs.subnet) : ""}</div>
        </div>
        ${details}
      </ha-card>
      <style>${this._css()}</style>`;

    this._bind();
    this._fit();
    this._fitViewport();
  }

  _css() {
    return `
      :host { display: block; height: 100%; }
      ha-card { overflow: hidden; }
      ha-card.fill { display: flex; flex-direction: column; height: 100%; }
      .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 12px 16px 4px; }
      .title { font-size: 16px; font-weight: 600; color: var(--primary-text-color); }
      .chips { display: flex; gap: 6px; flex-wrap: wrap; }
      .chip { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; padding: 3px 9px; border-radius: 999px;
              background: var(--secondary-background-color, rgba(127,127,127,.12)); color: var(--secondary-text-color); }
      .chip.total { opacity: .75; }
      .d { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
      .mapwrap { position: relative; min-height: 320px; overflow: hidden; }
      .mapwrap.fill { flex: 1 1 auto; min-height: 280px; height: auto; }
      svg { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; }
      svg:active { cursor: grabbing; }
      .link { fill: none; stroke: #5b6773; stroke-width: 1.6; stroke-linejoin: round; stroke-linecap: round; }
      .link.wl { stroke-dasharray: 5 4; }
      .link.radio { stroke-dasharray: 2 3.5; }
      .elabel { font-size: 10.5px; fill: #4a5560; paint-order: stroke; stroke: var(--card-background-color, #fff);
                stroke-width: 3px; stroke-linejoin: round; }
      .node { cursor: pointer; outline: none; }
      .node > rect { transition: filter .15s ease, stroke-width .15s ease; }
      .node:hover > rect:first-of-type, .node:focus > rect:first-of-type { stroke: #0b63b8; stroke-width: 2.2; filter: drop-shadow(0 3px 7px rgba(20,40,70,.22)); }
      .node.selected > rect:first-of-type { stroke: #0b63b8; stroke-width: 2.4; }
      .zoom { position: absolute; right: 10px; top: 10px; display: flex; flex-direction: column; gap: 4px; }
      .zoom button { width: 28px; height: 28px; border-radius: 8px; border: 1px solid var(--divider-color, rgba(127,127,127,.3));
                     background: var(--card-background-color, #fff); color: var(--primary-text-color); cursor: pointer; font-size: 15px; line-height: 1; }
      .zoom button:hover { background: var(--secondary-background-color, rgba(127,127,127,.12)); }
      .hint { position: absolute; right: 12px; bottom: 6px; font-size: 10px; color: var(--secondary-text-color); opacity: .7; }
      .legend { position: absolute; left: 10px; top: 10px; z-index: 3; pointer-events: none;
                background: var(--card-background-color, #fff); border: 1px solid var(--divider-color, rgba(127,127,127,.3));
                border-radius: 9px; padding: 7px 11px 8px; box-shadow: 0 1px 5px rgba(0,0,0,.08); opacity: .96; }
      .legend-t { font-size: 10.5px; font-weight: 700; color: var(--primary-text-color); margin-bottom: 4px; }
      .lrow { display: flex; align-items: center; gap: 8px; font-size: 10.5px; color: var(--secondary-text-color);
              line-height: 1.65; white-space: nowrap; }
      .ln { position: relative; flex: 0 0 34px; height: 2px; background: #5b6773; border-radius: 1px; }
      .ln::after { content: ""; position: absolute; right: -1px; top: -2.5px; border-left: 5px solid #5b6773;
                   border-top: 2.9px solid transparent; border-bottom: 2.9px solid transparent; }
      .ln.wifi { background: repeating-linear-gradient(90deg, #5b6773 0 5px, transparent 5px 9px); }
      .ln.radio { background: repeating-linear-gradient(90deg, #5b6773 0 2px, transparent 2px 5.5px); }
      .details { margin: 0 16px 12px; padding: 10px 12px; border-radius: 10px; background: var(--secondary-background-color, rgba(127,127,127,.1)); }
      .details-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; color: var(--primary-text-color); }
      .details-head b { font-size: 14px; }
      .details .close { margin-left: auto; border: none; background: none; color: var(--secondary-text-color); font-size: 20px; cursor: pointer; line-height: 1; }
      .details-grid { display: grid; grid-template-columns: max-content 1fr; gap: 3px 12px; margin-top: 8px; font-size: 12px; color: var(--secondary-text-color); }
      .details-grid code { color: var(--primary-text-color); font-size: 12px; }
      .details .more { margin-top: 10px; border: none; border-radius: 8px; padding: 6px 12px; cursor: pointer;
                       background: var(--primary-color, #03a9f4); color: var(--text-primary-color, #fff); font-size: 12px; }
      .empty { padding: 24px; color: var(--secondary-text-color); display: grid; gap: 8px; }
      .empty code { color: var(--primary-text-color); }
    `;
  }

  _applyView() {
    const scene = this.shadowRoot.querySelector(".scene");
    if (scene) {
      scene.setAttribute(
        "transform",
        `translate(${this._view.x} ${this._view.y}) scale(${this._view.k})`,
      );
    }
  }

  _bind() {
    const svg = this.shadowRoot.querySelector("svg");
    if (!svg) return;

    svg.addEventListener("click", (event) => {
      const more = event.target.closest("[data-more]");
      if (more) {
        this.dispatchEvent(
          new CustomEvent("hass-more-info", {
            detail: { entityId: more.dataset.more },
            bubbles: true,
            composed: true,
          }),
        );
        return;
      }
      if (event.target.closest("[data-close]")) {
        this._selected = null;
        this._render();
        return;
      }
      const btn = event.target.closest("[data-zoom]");
      if (btn) {
        const kind = btn.dataset.zoom;
        if (kind === "reset") this._view = { x: 0, y: 0, k: 1 };
        if (kind === "in") this._view.k = Math.min(4, this._view.k * 1.25);
        if (kind === "out") this._view.k = Math.max(0.4, this._view.k / 1.25);
        this._applyView();
        return;
      }
      const node = event.target.closest(".node");
      if (node) {
        const key = node.dataset.key || "";
        this._selected = key.startsWith("__") ? null : key;
        this._render();
      }
    });

    svg.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const node = event.target.closest(".node");
      if (node) {
        event.preventDefault();
        const key = node.dataset.key || "";
        this._selected = key.startsWith("__") ? null : key;
        this._render();
      }
    });

    svg.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.12 : 0.89;
        this._view.k = Math.min(4, Math.max(0.4, this._view.k * factor));
        this._applyView();
      },
      { passive: false },
    );

    let start = null;
    svg.addEventListener("pointerdown", (event) => {
      if (event.target.closest(".node")) return;
      // при полном обзоре (k ≈ 1) панорамирование не нужно — только случайно сдвинет схему
      if (this._view.k <= 1.01) return;
      start = { x: event.clientX, y: event.clientY, vx: this._view.x, vy: this._view.y, moved: false };
      svg.setPointerCapture(event.pointerId);
    });
    svg.addEventListener("pointermove", (event) => {
      if (!start) return;
      if (!start.moved) {
        if (Math.abs(event.clientX - start.x) + Math.abs(event.clientY - start.y) < 5) return;
        start.moved = true;
      }
      const box = svg.getBoundingClientRect();
      const scale = Math.max(
        this._vbW / box.width,
        (this._vbH || this._vbW) / box.height,
      );
      this._view.x = start.vx + (event.clientX - start.x) * scale;
      this._view.y = start.vy + (event.clientY - start.y) * scale;
      this._applyView();
    });
    const stop = () => {
      start = null;
    };
    svg.addEventListener("pointerup", stop);
    svg.addEventListener("pointercancel", stop);
  }
}

customElements.define("lan-map-card", LanMapCard);
window.customCards = window.customCards || [];
window.customCards.push({
  type: "lan-map-card",
  name: "LAN Map",
  description: "Блок-схема сети: LAN + Zigbee/Bluetooth из Home Assistant",
});
