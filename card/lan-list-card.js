/*
 * LAN List Card — единый список всех устройств домашней сети:
 *   • LAN   — из сенсора сканера (sensor.lan_devices);
 *   • Zigbee / Bluetooth / Matter — из реестра устройств Home Assistant.
 *
 * Компактная таблица: устройства раскладываются в 1–4 колонки по ширине карточки.
 *
 * type: custom:lan-list-card
 * entity: sensor.lan_devices
 * columns: 3          # максимум колонок (по умолчанию 3)
 * compact: true       # плотные строки (по умолчанию)
 * new_hours: 24       # помечать «новое», если first_seen моложе N часов (0 — выкл.)
 *
 * Установка: Settings → Dashboards → Resources → Add → JavaScript module
 *   /local/lan-list-card.js
 */

const STATUS = {
  online:  { color: "var(--success-color, #43a047)", label: "Онлайн",     rank: 0 },
  recent:  { color: "var(--warning-color, #ffa600)", label: "Недавно",    rank: 1 },
  offline: { color: "var(--error-color, #db4437)",   label: "Офлайн",     rank: 2 },
  unknown: { color: "var(--disabled-text-color, #9e9e9e)", label: "?",     rank: 3 },
};

const LINKS = {
  lan:     { label: "LAN",       icon: "mdi:ethernet",        short: "LAN" },
  zigbee:  { label: "Zigbee",    icon: "mdi:zigbee",          short: "Zigbee" },
  ble:     { label: "Bluetooth", icon: "mdi:bluetooth",       short: "BLE" },
  matter:  { label: "Matter",    icon: "mdi:home-automation", short: "Matter" },
};

const ICONS = {
  router: "mdi:router-network",
  server: "mdi:server",
  nas:    "mdi:nas",
  phone:  "mdi:cellphone",
  pc:     "mdi:desktop-tower-monitor",
  camera: "mdi:cctv",
  tv:     "mdi:television",
  vacuum: "mdi:robot-vacuum",
  iot:    "mdi:chip",
  default: "mdi:lan-connect",
};

function guessIcon(name, ports) {
  const n = (name || "").toLowerCase();
  if (/router|gw|gateway|rt-|keenetic|mikrotik/.test(n)) return ICONS.router;
  if (/proxmox|pve|esxi|hypervisor|server|сервер/.test(n)) return ICONS.server;
  if (/nas|xpenology|synology|qnap|хранилищ/.test(n)) return ICONS.nas;
  if (/redmi|phone|mobile|samsung|iphone|pixel/.test(n)) return ICONS.phone;
  if (/desktop|pc|laptop|windows/.test(n)) return ICONS.pc;
  if (/camera|cctv|видеосервер|видеонаблюд|nvr|web viewer/.test(n)) return ICONS.camera;
  if (/tv|телевизор|приставк/.test(n)) return ICONS.tv;
  if (/vacuum|пылесос/.test(n)) return ICONS.vacuum;
  if (/tuya|xiaomi|esp|smart|ламп|датчик/.test(n)) return ICONS.iot;
  if (Array.isArray(ports) && ports.some((p) => p === 6668)) return ICONS.iot;
  return ICONS.default;
}

function normMac(value) {
  return String(value || "").toLowerCase().replace(/[^0-9a-f]/g, "");
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function truncate(value, max) {
  return value && value.length > max ? value.slice(0, max - 1) + "…" : value || "";
}

class LanListCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._filter = "";
    this._link = "all";
    this._lastStamp = null;
    this._registry = null;
    this._registryLoading = false;
    this._registryAt = 0;
    this._ro = null;
  }

  static getStubConfig() {
    return { entity: "sensor.lan_devices", columns: 3 };
  }

  setConfig(config) {
    this._config = {
      entity: "sensor.lan_devices",
      title: "Все устройства сети",
      show_ports: true,
      radio: true,
      columns: 3,
      compact: true,
      new_hours: 24,
      ...config,
    };
    this._lastStamp = null;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const state = hass.states[this._config?.entity];
    const stamp = state ? `${state.last_updated}:${Object.keys(hass.states).length}` : null;
    if (this._config?.radio !== false && !this._registry && !this._registryLoading) {
      this._loadRegistry();
    } else if (this._registry && Date.now() - this._registryAt > 600000 && !this._registryLoading) {
      this._loadRegistry();
    }
    if (stamp !== this._lastStamp) {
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
      this._lastStamp = null;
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

  /* ---------- тип связи и MAC устройства из реестра HA ---------- */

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
      if (type === "mac" || type === "bluetooth") return normMac(conn[1]);
    }
    for (const pair of dev.identifiers || []) {
      const dom = String(pair[0] || "").toLowerCase();
      if (dom === "bluetooth" && /^[0-9a-f:]{17}$/i.test(String(pair[1] || ""))) return normMac(pair[1]);
    }
    return "";
  }

  _namesByMac() {
    const map = new Map();
    if (!this._registry) return map;
    for (const dev of this._registry.devices) {
      const mac = this._deviceMac(dev);
      const name = dev.name_by_user || dev.name;
      if (mac && name) map.set(mac, name);
    }
    return map;
  }

  /* ---------- данные ---------- */

  _lanDevices() {
    const state = this._hass?.states?.[this._config?.entity];
    if (!state) return { missing: true, devices: [], attrs: {} };
    const raw = (state.attributes && state.attributes.devices) || {};
    const namesByMac = this._namesByMac();
    const devices = Object.entries(raw).map(([key, dev]) => {
      const mac = dev.mac || "";
      return {
        key,
        ip: dev.ip || "",
        mac,
        name: dev.name || namesByMac.get(normMac(mac)) || "",
        status: STATUS[dev.status] ? dev.status : "unknown",
        last_seen: dev.last_seen || "",
        first_seen: dev.first_seen || "",
        ports: Array.isArray(dev.ports) ? dev.ports : [],
        model: "",
        link: "lan",
        entity: this._entityId({ key }),
      };
    });
    return { missing: false, devices, attrs: state.attributes || {} };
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
      if (mac && scanned.has(mac)) continue;
      const alive = ids.filter((id) => {
        const st = this._hass.states[id].state;
        return st !== "unavailable" && st !== "unknown";
      }).length;
      out.push({
        key: "dev:" + dev.id,
        ip: "",
        mac: mac ? mac.replace(/(.{2})(?=.)/g, "$1:").toUpperCase() : "",
        name: dev.name_by_user || dev.name || dev.model || "Устройство",
        status: alive ? "online" : "offline",
        last_seen: "",
        ports: [],
        model: [dev.manufacturer, dev.model].filter(Boolean).join(" "),
        link,
        entity: ids[0],
      });
    }
    return out;
  }

  _data() {
    const lan = this._lanDevices();
    if (lan.missing) return { missing: true, devices: [], attrs: {} };
    const scanned = new Set(lan.devices.map((d) => normMac(d.mac)).filter(Boolean));
    const devices = [...lan.devices, ...this._radioDevices(scanned)];
    devices.sort(
      (a, b) =>
        STATUS[a.status].rank - STATUS[b.status].rank ||
        a.name.localeCompare(b.name, "ru") ||
        a.ip.localeCompare(b.ip),
    );
    return { missing: false, devices, attrs: lan.attrs };
  }

  _slug(key) {
    return String(key).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  }

  _entityId(dev) {
    if (dev.entity) return dev.entity;
    return `${this._config.device_entity_prefix || "sensor.lan_"}${this._slug(dev.key)}`;
  }

  /* ---------- колонки ---------- */

  /* подбираем число колонок по фактической ширине карточки */
  _applyColumns() {
    const list = this.shadowRoot.querySelector(".list");
    if (!list) return;
    const width = list.clientWidth || this.clientWidth || 0;
    const max = Math.max(1, Math.min(4, Number(this._config.columns) || 3));
    const minCol = this._config.compact === false ? 330 : 280;
    const cols = width ? Math.max(1, Math.min(max, Math.floor(width / minCol))) : 1;
    list.style.setProperty("--cols", String(cols));
  }

  _observe() {
    const list = this.shadowRoot.querySelector(".list");
    if (!list || typeof ResizeObserver === "undefined") return;
    if (this._ro) this._ro.disconnect();
    this._ro = new ResizeObserver(() => this._applyColumns());
    this._ro.observe(list);
  }

  disconnectedCallback() {
    if (this._ro) this._ro.disconnect();
    this._ro = null;
  }

  /* ---------- отрисовка ---------- */

  _filteredDevices() {
    const { missing, devices } = this._data();
    if (missing) return { missing: true, devices: [], filtered: [] };
    const needle = this._filter.trim().toLowerCase();
    const filtered = devices.filter((d) => {
      if (this._link !== "all" && d.link !== this._link) return false;
      if (!needle) return true;
      return `${d.name} ${d.ip} ${d.mac} ${d.model} ${d.link}`.toLowerCase().includes(needle);
    });
    return { missing: false, devices, filtered };
  }

  _render() {
    if (!this._config) return;
    const { missing, devices, filtered } = this._filteredDevices();
    if (missing) {
      this.shadowRoot.innerHTML = `
        <ha-card>
          <div class="empty">
            <b>Нет данных сканера</b>
            <div>Сущность <code>${esc(this._config.entity)}</code> не найдена.</div>
          </div>
        </ha-card>`;
      return;
    }

    const counts = { online: 0, recent: 0, offline: 0, unknown: 0 };
    const byLink = { all: devices.length, lan: 0, zigbee: 0, ble: 0, matter: 0 };
    for (const dev of devices) {
      counts[dev.status] = (counts[dev.status] || 0) + 1;
      byLink[dev.link] = (byLink[dev.link] || 0) + 1;
    }

    const tabs = ["all", "lan", "zigbee", "ble", "matter"]
      .filter((link) => link === "all" || byLink[link])
      .map((link) => {
        const label = link === "all" ? "Все" : LINKS[link].label;
        const active = this._link === link ? " active" : "";
        return `<button class="tab${active}" data-link="${link}">${label}<span class="tab-n">${byLink[link]}</span></button>`;
      }).join("");

    this.shadowRoot.innerHTML = `
      <ha-card>
        <div class="head">
          <div class="left">
            <span class="title">${esc(this._config.title)}</span>
            <span class="counter online" title="Онлайн"><span class="dot"></span>${counts.online}</span>
            <span class="counter recent" title="Видели за 24 ч"><span class="dot"></span>${counts.recent}</span>
            <span class="counter offline" title="Офлайн"><span class="dot"></span>${counts.offline}</span>
          </div>
          <div class="right">
            <div class="tabs">${tabs}</div>
            <span class="count">${filtered.length}/${devices.length}</span>
            <button class="collapse" title="Свернуть/развернуть">⌃</button>
          </div>
        </div>
        <div class="toolbar">
          <ha-icon icon="mdi:magnify" class="search-icon"></ha-icon>
          <input type="text" class="search" placeholder="Поиск: имя, IP, MAC, модель" value="${esc(this._filter)}">
        </div>
        <div class="list" style="--cols:${Math.max(1, Math.min(4, Number(this._config.columns) || 3))}">
          ${filtered.map((dev) => this._row(dev)).join("") || `<div class="empty">Устройства не найдены</div>`}
        </div>
      </ha-card>
      <style>${this._css()}</style>`;

    this._bind();
    this._applyColumns();
    this._observe();
  }

  _shortMac(mac) {
    const parts = String(mac || "").split(":");
    if (parts.length !== 6) return mac;
    return "…:" + parts.slice(3).join(":");
  }

  /* устройство впервые замечено меньше N часов назад */
  _isNew(dev) {
    if (!dev.first_seen) return false;
    const hours = Number(this._config.new_hours ?? 24);
    if (!hours) return false;
    const seen = Date.parse(dev.first_seen);
    if (Number.isNaN(seen)) return false;
    return Date.now() - seen < hours * 3600 * 1000;
  }

  _row(dev) {
    const st = STATUS[dev.status] || STATUS.unknown;
    const ent = this._entityId(dev);
    const hasEnt = !!this._hass?.states?.[ent];
    const link = LINKS[dev.link] || LINKS.lan;
    const icon = dev.link === "lan" ? guessIcon(dev.name, dev.ports) : link.icon;
    const compact = this._config.compact !== false;
    const isNew = this._isNew(dev);
    const ports = dev.ports?.length
      ? `<span class="meta ports" title="Открытые порты">${this._config.show_ports ? dev.ports.join(", ") : dev.ports.length + " п."}</span>`
      : "";
    const mac = dev.mac
      ? `<span class="meta mac" title="${esc(dev.mac)}">${esc(compact ? this._shortMac(dev.mac) : dev.mac)}</span>`
      : "";
    const ip = dev.ip ? `<span class="meta ip">${esc(dev.ip)}</span>` : "";
    const model = dev.model ? `<span class="meta model" title="${esc(dev.model)}">${esc(truncate(dev.model, 28))}</span>` : "";
    const ts = dev.last_seen && !compact
      ? `<span class="meta seen">${esc(dev.last_seen.replace("T", " ").slice(0, 16))}</span>`
      : "";
    return `
      <div class="row ${dev.status}${hasEnt ? "" : " plain"}" data-ent="${hasEnt ? esc(ent) : ""}" tabindex="0" role="button">
        <div class="avatar link-${dev.link}"><ha-icon icon="${icon}"></ha-icon></div>
        <div class="info">
          <div class="line1">
            <span class="name-text">${esc(truncate(dev.name || dev.ip || dev.mac, 30))}</span>
            ${isNew ? `<span class="badge new" title="Впервые замечено: ${esc(dev.first_seen.replace("T", " ").slice(0, 16))}">новое</span>` : ""}
            <span class="badge ${dev.link}">${link.short}</span>
            ${!dev.name ? `<span class="badge unknown" title="Имя не определено">?</span>` : ""}
          </div>
          <div class="line2">${ip}${ports}${mac}${model}${ts}</div>
        </div>
        <div class="status" title="${st.label}">
          <span class="dot" style="background:${st.color}"></span>
          <span class="lbl">${st.label}</span>
        </div>
      </div>`;
  }

  _css() {
    return `
      :host { display: block; }
      ha-card { overflow: hidden; }
      .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 10px 14px 6px; }
      .left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
      .title { font-size: 15px; font-weight: 600; color: var(--primary-text-color); }
      .counter { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--secondary-text-color); }
      .counter .dot { width: 7px; height: 7px; border-radius: 50%; }
      .counter.online .dot { background: var(--success-color, #43a047); }
      .counter.recent .dot { background: var(--warning-color, #ffa600); }
      .counter.offline .dot { background: var(--error-color, #db4437); }
      .right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .tabs { display: flex; gap: 4px; flex-wrap: wrap; }
      .tab { font: inherit; font-size: 11px; padding: 3px 9px; border-radius: 999px; cursor: pointer;
             border: 1px solid var(--divider-color, rgba(127,127,127,.3)); background: transparent;
             color: var(--secondary-text-color); display: inline-flex; gap: 5px; align-items: center; }
      .tab.active { background: var(--primary-color, #03a9f4); border-color: var(--primary-color, #03a9f4); color: var(--text-primary-color, #fff); }
      .tab-n { font-size: 10px; opacity: .8; }
      .count { font-size: 11px; color: var(--secondary-text-color); }
      .collapse { border: none; background: transparent; color: var(--secondary-text-color); cursor: pointer; font-size: 14px; padding: 0 2px; }
      .toolbar { display: flex; align-items: center; gap: 6px; padding: 2px 14px 8px; }
      .search-icon { --mdc-icon-size: 16px; color: var(--secondary-text-color); }
      .search { flex: 1; min-width: 120px; padding: 4px 8px; border-radius: 6px; font-size: 12px; outline: none;
                border: 1px solid var(--divider-color, rgba(127,127,127,.3));
                background: var(--secondary-background-color, rgba(127,127,127,.06)); color: var(--primary-text-color); }
      .search:focus { border-color: var(--primary-color, #03a9f4); }
      .list { display: grid; grid-template-columns: repeat(var(--cols, 1), minmax(0, 1fr));
              gap: 3px 10px; padding: 0 10px 10px; }
      .row { display: flex; align-items: center; gap: 8px; padding: 4px 6px; border-radius: 8px; min-width: 0;
             cursor: pointer; outline: none; border: 1px solid transparent; transition: background .12s, border-color .12s; }
      .row:hover, .row:focus { background: var(--secondary-background-color, rgba(127,127,127,.08)); border-color: var(--divider-color, rgba(127,127,127,.2)); }
      .row.plain { cursor: default; }
      .avatar { width: 26px; height: 26px; border-radius: 7px; display: grid; place-items: center; flex-shrink: 0;
                background: var(--secondary-background-color, rgba(127,127,127,.1)); }
      .avatar ha-icon { --mdc-icon-size: 16px; color: var(--secondary-text-color); }
      .avatar.link-zigbee ha-icon { color: #f2a900; }
      .avatar.link-ble ha-icon { color: #2196f3; }
      .avatar.link-matter ha-icon { color: #7c4dff; }
      .info { flex: 1; min-width: 0; }
      .line1 { display: flex; align-items: center; gap: 5px; min-width: 0; }
      .name-text { font-size: 13px; font-weight: 500; color: var(--primary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .badge { font-size: 9px; font-weight: 700; text-transform: uppercase; padding: 0 4px; border-radius: 3px; flex-shrink: 0;
               background: rgba(127,127,127,.15); color: var(--secondary-text-color); letter-spacing: .02em; }
      .badge.lan { background: rgba(3,169,244,.16); color: #0288d1; }
      .badge.zigbee { background: rgba(242,169,0,.2); color: #b07d00; }
      .badge.ble { background: rgba(33,150,243,.16); color: #1565c0; }
      .badge.matter { background: rgba(124,77,255,.18); color: #5e35b1; }
      .badge.unknown { background: rgba(219,68,55,.16); color: #c62828; }
      .badge.new { background: rgba(76,175,80,.2); color: #2e7d32; }
      .line2 { display: flex; align-items: baseline; gap: 6px; min-width: 0; overflow: hidden; white-space: nowrap;
               font-size: 10.5px; color: var(--secondary-text-color); }
      .meta { overflow: hidden; text-overflow: ellipsis; }
      .meta.ip { font-variant-numeric: tabular-nums; }
      .meta.ports { opacity: .85; }
      .meta.mac { opacity: .7; font-variant-numeric: tabular-nums; }
      .meta.model { opacity: .7; }
      .status { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }
      .status .dot { width: 7px; height: 7px; border-radius: 50%; }
      .status .lbl { font-size: 10px; color: var(--secondary-text-color); }
      .empty { grid-column: 1 / -1; padding: 20px; color: var(--secondary-text-color); text-align: center; }
      @media (max-width: 700px) {
        .status .lbl { display: none; }
        .tabs { display: none; }
      }
    `;
  }

  /* обновление только списка — поле поиска не теряет фокус */
  _renderList() {
    const { missing, devices, filtered } = this._filteredDevices();
    if (missing) return;
    const list = this.shadowRoot.querySelector(".list");
    if (list) {
      list.innerHTML = filtered.map((dev) => this._row(dev)).join("") ||
        `<div class="empty">Устройства не найдены</div>`;
    }
    const count = this.shadowRoot.querySelector(".count");
    if (count) count.textContent = `${filtered.length}/${devices.length}`;
  }

  _bind() {
    const search = this.shadowRoot.querySelector(".search");
    if (search) {
      search.addEventListener("input", (e) => {
        this._filter = e.target.value;
        this._renderList();
      });
    }

    this.shadowRoot.querySelectorAll(".tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        this._link = tab.dataset.link;
        this.shadowRoot.querySelectorAll(".tab").forEach((t) => {
          t.classList.toggle("active", t.dataset.link === this._link);
        });
        this._renderList();
      });
    });

    const collapse = this.shadowRoot.querySelector(".collapse");
    if (collapse) {
      collapse.addEventListener("click", () => {
        this._collapsed = !this._collapsed;
        const list = this.shadowRoot.querySelector(".list");
        if (list) list.style.display = this._collapsed ? "none" : "";
        collapse.textContent = this._collapsed ? "⌄" : "⌃";
      });
    }

    this.shadowRoot.addEventListener("click", (e) => {
      const target = e.target.closest("[data-ent]");
      const ent = target && target.dataset.ent;
      if (!ent) return;
      this.dispatchEvent(new CustomEvent("hass-more-info", {
        detail: { entityId: ent }, bubbles: true, composed: true,
      }));
    });

    this.shadowRoot.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const row = e.target.closest(".row");
      const ent = row && row.dataset.ent;
      if (!ent) return;
      e.preventDefault();
      this.dispatchEvent(new CustomEvent("hass-more-info", {
        detail: { entityId: ent }, bubbles: true, composed: true,
      }));
    });
  }
}

customElements.define("lan-list-card", LanListCard);
window.customCards = window.customCards || [];
window.customCards.push({
  type: "lan-list-card",
  name: "LAN List",
  description: "Список всех устройств: LAN из сканера + Zigbee/Bluetooth/Matter из Home Assistant",
});
