#!/usr/bin/env python3
"""LAN scan -> Home Assistant states.

Сканирует подсеть TCP-подключениями (без raw-сокетов и root), читает ARP-таблицу,
ведёт историю устройств по MAC и публикует сенсоры в Home Assistant через REST API.

Имена устройств берутся из нескольких источников (первый непустой побеждает):
    1. config.json → "names" (ручная карта MAC/IP → имя, самый надёжный способ);
    2. SSDP (UPnP) — friendlyName из описания устройства (NAS, ТВ, медиасерверы);
    3. NetBIOS (UDP 137) — имена Windows-ПК и Samba;
    4. HTTP/HTTPS — <title> или заголовок Server (роутер, NAS, видеосервер);
    5. reverse DNS через резолвер роутера.

Примеры:
    python3 lan_scan.py --dry-run --once
    python3 lan_scan.py --once
    python3 lan_scan.py --loop

Конфиг: config.json рядом со скриптом (см. config.example.json).
Токен HA: файл, указанный в token_file (по умолчанию ~/.config/lan-map/ha_token).
"""

from __future__ import annotations

import argparse
import asyncio
import errno
import ipaddress
import json
import os
import re
import socket
import ssl
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent

DEFAULTS: dict[str, Any] = {
    "subnet": "192.168.1.0/24",
    "ports": [80, 443, 22, 53, 445, 554, 8123, 8006, 1883, 6668],
    "timeout": 0.35,
    "concurrency": 64,
    "interval_seconds": 300,
    "recent_hours": 24,
    "prune_days": 30,
    "ha_url": "http://192.168.1.10:8123",
    "token_file": "~/.config/lan-map/ha_token",
    "entity_prefix": "lan",
    "publish_device_entities": True,
    "state_file": "state.json",
    # определение имён
    "resolve_names": True,
    "ssdp": True,
    "netbios": True,
    "http_title": True,
    "names": {},
}

NAME_ORDER = ("config", "ssdp", "netbios", "http", "dns")

# Служебные имена NetBIOS, которые не являются именем компьютера
NB_BAD = {"WORKGROUP", "MSHOME", "HOME", "__MSBROWSE__", "IS~", "LOCAL"}


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts).astimezone().isoformat(timespec="seconds")


def log(msg: str) -> None:
    print(f"{datetime.now().strftime('%Y-%m-%d %H:%M:%S')} {msg}", flush=True)


def load_config(path: Path) -> dict[str, Any]:
    cfg = dict(DEFAULTS)
    if path.exists():
        cfg.update(json.loads(path.read_text(encoding="utf-8")))
    return cfg


def load_state(path: Path) -> dict[str, Any]:
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("devices"), dict):
                return data
        except (OSError, json.JSONDecodeError):
            pass
    return {"devices": {}}


def save_state(path: Path, state: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)


def slugify(value: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "_", value.lower()).strip("_")
    return s or "device"


def read_gateway() -> str:
    try:
        out = subprocess.run(
            ["ip", "-4", "route", "show", "default"],
            capture_output=True, text=True, timeout=5,
        ).stdout
        m = re.search(r"default via (\d+\.\d+\.\d+\.\d+)", out)
        return m.group(1) if m else ""
    except (OSError, subprocess.SubprocessError):
        return ""


def local_addresses() -> dict[str, str]:
    """{ip: mac} для интерфейсов этой машины (сами себя в ARP не видим)."""
    result: dict[str, str] = {}
    try:
        links = subprocess.run(["ip", "-o", "link", "show"],
                               capture_output=True, text=True, timeout=3).stdout
        addrs = subprocess.run(["ip", "-o", "-4", "addr", "show"],
                               capture_output=True, text=True, timeout=3).stdout
    except (OSError, subprocess.SubprocessError):
        return result
    macs: dict[str, str] = {}
    for line in links.splitlines():
        m = re.match(r"\d+:\s+(\S+):.*link/\S+\s+([0-9a-f:]{17})", line)
        if m:
            macs[m.group(1).split("@")[0]] = m.group(2)
    for line in addrs.splitlines():
        m = re.match(r"\d+:\s+(\S+)\s+inet\s+(\d+\.\d+\.\d+\.\d+)/", line)
        if m and m.group(1) in macs:
            result[m.group(2)] = macs[m.group(1)]
    return result


def read_arp() -> dict[str, dict[str, str]]:
    """ip neigh -> {ip: {mac, state}}."""
    result: dict[str, dict[str, str]] = {}
    try:
        out = subprocess.run(
            ["ip", "neigh", "show"],
            capture_output=True, text=True, timeout=5,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return result
    for line in out.splitlines():
        parts = line.split()
        if not parts:
            continue
        ip, state = parts[0], parts[-1]
        mac = ""
        if "lladdr" in parts:
            idx = parts.index("lladdr")
            if idx + 1 < len(parts):
                mac = parts[idx + 1].lower()
        if state.upper() == "FAILED" and not mac:
            continue
        result[ip] = {"mac": mac, "state": state.upper()}
    return result


@dataclass
class HostResult:
    ip: str
    up: bool
    ports: list[int] = field(default_factory=list)
    name: str = ""


async def probe_host(ip: str, ports: list[int], timeout: float,
                     sem: asyncio.Semaphore) -> HostResult:
    """Собираем все открытые порты из списка; отказ в соединении = хост жив."""
    async with sem:
        opened: list[int] = []
        up = False
        for port in ports:
            try:
                fut = asyncio.open_connection(ip, port)
                _, writer = await asyncio.wait_for(fut, timeout=timeout)
                writer.close()
                try:
                    await writer.wait_closed()
                except OSError:
                    pass
                opened.append(port)
                up = True
            except ConnectionRefusedError:
                up = True
            except (asyncio.TimeoutError, TimeoutError):
                continue
            except OSError as exc:
                if exc.errno in (errno.ECONNREFUSED, errno.ECONNRESET):
                    up = True
                elif exc.errno in (errno.EHOSTUNREACH, errno.ENETUNREACH):
                    return HostResult(ip=ip, up=False)
        return HostResult(ip=ip, up=up, ports=opened)


async def resolve_name(ip: str, timeout: float = 1.0) -> str:
    """reverse DNS через резолвер (обычно роутер)."""
    try:
        host, _, _ = await asyncio.wait_for(
            asyncio.to_thread(socket.gethostbyaddr, ip), timeout=timeout)
        return host.split(".")[0]
    except (OSError, asyncio.TimeoutError):
        return ""


async def scan(subnet: str, ports: list[int], timeout: float,
               concurrency: int) -> tuple[list[HostResult], float]:
    network = ipaddress.ip_network(subnet, strict=False)
    sem = asyncio.Semaphore(concurrency)
    started = time.monotonic()
    hosts = list(network.hosts())
    results = await asyncio.gather(*(probe_host(str(ip), ports, timeout, sem) for ip in hosts))
    up = [r for r in results if r.up]
    names = await asyncio.gather(*(resolve_name(r.ip) for r in up))
    for host, name in zip(up, names):
        host.name = name
    return up, time.monotonic() - started


# ---------------------------------------------------------------- имена устройств

def clean_name(value: str, limit: int = 40) -> str:
    name = re.sub(r"\s+", " ", value or "").strip(" .\t\r\n")
    return name[:limit]


def netbios_name(ip: str, timeout: float = 0.8) -> str:
    """NetBIOS Node Status (UDP 137) — имя Windows-ПК или Samba."""
    enc = b"\x20" + b"".join(
        bytes([ord("A") + (b >> 4), ord("A") + (b & 0x0F)]) for b in b"*".ljust(16, b"\x00")
    ) + b"\x00"
    packet = b"\x12\x34" + struct.pack(">HHHHH", 0, 1, 0, 0, 0) + enc + struct.pack(">HH", 0x21, 1)
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.settimeout(timeout)
    try:
        sock.sendto(packet, (ip, 137))
        data, _ = sock.recvfrom(2048)
    except OSError:
        return ""
    finally:
        sock.close()
    # Разбор «на глаз»: имена в ответе лежат ASCII-строками, служебные отбрасываем
    for raw in re.findall(rb"[ -~]{3,15}", data[55:] if len(data) > 55 else data):
        candidate = raw.decode("ascii", "ignore").strip()
        candidate = candidate.lstrip("\x00\x01\x02\x03\x04\x05\x06\x07\x08\t")
        candidate = re.sub(r"^[^\w-]+", "", candidate)
        if not candidate or len(candidate) < 3:
            continue
        if candidate.upper() in NB_BAD or candidate.upper().startswith("IS~"):
            continue
        return candidate
    return ""


def _http_probe(ip: str, port: int, use_tls: bool, timeout: float = 1.2) -> tuple[str, str]:
    """(title, server) с веб-страницы устройства."""
    sock: socket.socket | None = None
    try:
        sock = socket.create_connection((ip, port), timeout=timeout)
        sock.settimeout(timeout)
        if use_tls:
            ctx = ssl._create_unverified_context()
            sock = ctx.wrap_socket(sock, server_hostname=ip)
        request = (
            f"GET / HTTP/1.1\r\nHost: {ip}\r\nUser-Agent: lan-scan\r\n"
            "Accept: text/html\r\nConnection: close\r\n\r\n"
        )
        sock.sendall(request.encode())
        buf = b""
        while len(buf) < 16384:
            chunk = sock.recv(4096)
            if not chunk:
                break
            buf += chunk
        text = buf.decode("utf-8", "ignore")
    except (OSError, ssl.SSLError):
        return "", ""
    finally:
        if sock is not None:
            try:
                sock.close()
            except OSError:
                pass
    title = ""
    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", text)
    if m:
        title = clean_name(re.sub(r"(?is)<[^>]+>", " ", m.group(1)))
    server = ""
    m = re.search(r"(?im)^server:\s*(.+)$", text)
    if m:
        server = clean_name(m.group(1), 30)
    return title, server


def http_name(ip: str, ports: list[int], timeout: float = 1.2) -> str:
    """Имя из веб-интерфейса: сначала HTTPS, потом HTTP, потом остальные веб-порты."""
    web_ports = [443, 80, 8123, 8006, 5000, 5001, 5555, 8080, 8443, 8899, 9090, 2023]
    ordered: list[tuple[int, bool]] = []
    if 443 in ports or not ports:
        ordered.append((443, True))
    if 80 in ports or not ports:
        ordered.append((80, False))
    for port in web_ports:
        if port in ports and (port, port in (443, 8006, 8443, 5001)) not in ordered:
            ordered.append((port, port in (443, 8006, 8443, 5001)))
    generic = re.compile(
        r"(?i)^(caddy|nginx|apache|apache/[\d.]+|lighttpd|openresty|lua|"
        r"web server|hello!? welcome.*|index of /?|iis.*|.*default.*page.*)$"
    )
    for port, tls in ordered:
        title, server = _http_probe(ip, port, tls, timeout)
        if title and not generic.match(title):
            return title
        if server and not generic.match(server):
            return server
    return ""


def ssdp_scan(timeout: float = 2.0) -> dict[str, str]:
    """UPnP/SSDP: friendlyName устройств по IP (Synology, ТВ, медиасерверы)."""
    message = (
        "M-SEARCH * HTTP/1.1\r\n"
        "HOST: 239.255.255.250:1900\r\n"
        'MAN: "ssdp:discover"\r\n'
        "MX: 1\r\n"
        "ST: ssdp:all\r\n\r\n"
    ).encode()
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.settimeout(0.4)
    locations: dict[str, str] = {}
    try:
        sock.sendto(message, ("239.255.255.250", 1900))
        end = time.time() + timeout
        while time.time() < end:
            try:
                data, addr = sock.recvfrom(4096)
            except OSError:
                continue
            text = data.decode("utf-8", "ignore")
            m = re.search(r"(?im)^location:\s*(\S+)", text)
            if m and addr[0] not in locations:
                locations[addr[0]] = m.group(1)
    finally:
        sock.close()

    result: dict[str, str] = {}
    for ip, url in locations.items():
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                xml = resp.read(16384).decode("utf-8", "ignore")
        except (urllib.error.URLError, OSError, ValueError):
            continue
        m = re.search(r"(?is)<friendlyName>(.*?)</friendlyName>", xml)
        if m:
            name = clean_name(re.sub(r"(?is)<[^>]+>", " ", m.group(1)))
            if name:
                result[ip] = name
    return result


async def collect_names(hosts: list[HostResult], cfg: dict[str, Any]) -> dict[str, dict[str, str]]:
    """{ip: {источник: имя}} — все найденные варианты имени."""
    found: dict[str, dict[str, str]] = {h.ip: {} for h in hosts}
    if not cfg.get("resolve_names", True):
        return found

    async def guarded(fn: Any, *args: Any) -> Any:
        try:
            return await asyncio.wait_for(asyncio.to_thread(fn, *args), timeout=8.0)
        except (OSError, asyncio.TimeoutError, ValueError, AttributeError):
            return None

    # SSDP спрашиваем один раз на всю сеть
    if cfg.get("ssdp", True):
        upnp = await guarded(lambda: ssdp_scan(2.0))
        for ip, name in (upnp or {}).items():
            if ip in found and name:
                found[ip]["ssdp"] = clean_name(name)

    async def one(host: HostResult) -> None:
        known = found.setdefault(host.ip, {})
        if host.name:
            known["dns"] = clean_name(host.name)
        tasks = []
        if not host.name:
            tasks.append(("dns", guarded(lambda: socket.gethostbyaddr(host.ip)[0].split(".")[0])))
        if cfg.get("netbios", True):
            tasks.append(("netbios", guarded(netbios_name, host.ip)))
        if cfg.get("http_title", True):
            tasks.append(("http", guarded(http_name, host.ip, host.ports)))
        for source, coro in tasks:
            value = await coro
            if value and source not in known:
                known[source] = clean_name(str(value))

    await asyncio.gather(*(one(host) for host in hosts))
    return found


# ---------------------------------------------------------------- состояние и публикация

def pick_name(dev: dict[str, Any], ip: str, mac: str, resolved: dict[str, str],
              cfg: dict[str, Any]) -> tuple[str, str]:
    names_map: dict[str, str] = cfg.get("names") or {}
    for key in (mac, ip):
        value = names_map.get(key) if key else None
        if value:
            return clean_name(value), "config"
    for source in NAME_ORDER[1:]:
        value = resolved.get(source)
        if value:
            return value, source
    return "", ""


def update_state(state: dict[str, Any], up_hosts: list[HostResult],
                 arp: dict[str, dict[str, str]], cfg: dict[str, Any], now: float,
                 resolved_names: dict[str, dict[str, str]] | None = None) -> set[str]:
    devices: dict[str, Any] = state.setdefault("devices", {})
    resolved_names = resolved_names or {}
    seen: set[str] = set()
    local = local_addresses()
    # миграция: устройства, известные до появления флага, считаем уже объявленными
    for existing in devices.values():
        existing.setdefault("announced", True)
    for host in up_hosts:
        mac = arp.get(host.ip, {}).get("mac", "") or local.get(host.ip, "")
        if host.ip in local and not host.name:
            host.name = socket.gethostname()
        key = mac or f"ip:{host.ip}"
        if mac and f"ip:{host.ip}" in devices and f"ip:{host.ip}" != key:
            # ранее устройство было известно только по IP — переносим историю
            legacy = devices.pop(f"ip:{host.ip}")
            if not legacy.get("name"):
                host.name = host.name or ""
            devices.setdefault(key, legacy)
        seen.add(key)
        dev = devices.get(key, {"first_seen": now, "name": "", "mac": mac, "announced": False})
        dev.update({"ip": host.ip, "last_seen": now, "ports": host.ports})
        if mac:
            dev["mac"] = mac
        name, source = pick_name(dev, host.ip, mac, resolved_names.get(host.ip, {}), cfg)
        if not name and host.name:
            name, source = clean_name(host.name), "dns"
        if name:
            dev["name"], dev["name_source"] = name, source
        devices[key] = dev

    recent_cutoff = now - float(cfg["recent_hours"]) * 3600
    prune_cutoff = now - float(cfg["prune_days"]) * 86400
    names_map: dict[str, str] = cfg.get("names") or {}
    for key in list(devices):
        dev = devices[key]
        if float(dev.get("last_seen", 0)) < prune_cutoff:
            del devices[key]
            continue
        if not dev.get("name"):
            for lookup in (dev.get("mac"), dev.get("ip")):
                if lookup and names_map.get(lookup):
                    dev["name"] = clean_name(names_map[lookup])
                    dev["name_source"] = "config"
                    break
        if key in seen:
            dev["status"] = "online"
        elif float(dev["last_seen"]) >= recent_cutoff:
            dev["status"] = "recent"
        else:
            dev["status"] = "offline"

    # старые записи без MAC («ip:…») убираем, если это же устройство уже известно по MAC
    known_ips = {dev.get("ip") for key, dev in devices.items() if not key.startswith("ip:")}
    for key in list(devices):
        if key.startswith("ip:") and devices[key].get("ip") in known_ips:
            del devices[key]
    return seen


def read_token(token_file: str) -> str:
    path = Path(os.path.expanduser(token_file))
    if not path.exists():
        raise SystemExit(f"Нет файла с токеном: {path}")
    token = path.read_text(encoding="utf-8").strip()
    if not token:
        raise SystemExit(f"Пустой файл с токеном: {path}")
    return token


def ha_post(ha_url: str, token: str, entity_id: str, state: str,
            attributes: dict[str, Any]) -> int:
    payload = json.dumps({"state": state, "attributes": attributes}, ensure_ascii=False)
    req = urllib.request.Request(
        f"{ha_url.rstrip('/')}/api/states/{entity_id}",
        data=payload.encode("utf-8"),
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")[:200]
        log(f"HA publish error {entity_id}: HTTP {e.code} {body}")
        raise
    except urllib.error.URLError as e:
        log(f"HA publish error {entity_id}: {e}")
        raise


def publish(cfg: dict[str, Any], state: dict[str, Any], subnet: str,
            gateway: str, scanned_at: float, duration: float) -> int:
    token = read_token(cfg["token_file"])
    prefix = cfg["entity_prefix"]
    devices: dict[str, Any] = state["devices"]
    counts = {"online": 0, "recent": 0, "offline": 0}
    for dev in devices.values():
        counts[dev.get("status", "offline")] = counts.get(dev.get("status", "offline"), 0) + 1

    compact = {
        key: {
            "ip": dev.get("ip", ""),
            "mac": dev.get("mac", ""),
            "name": dev.get("name", ""),
            "name_source": dev.get("name_source", ""),
            "status": dev.get("status", "offline"),
            "last_seen": iso(float(dev.get("last_seen", 0))),
            "first_seen": iso(float(dev.get("first_seen", 0))),
            "ports": dev.get("ports", []),
        }
        for key, dev in sorted(devices.items())
    }
    sent = ha_post(cfg["ha_url"], token, f"sensor.{prefix}_devices",
                   str(counts.get("online", 0)), {
                       "devices": compact,
                       "online": counts.get("online", 0),
                       "recent": counts.get("recent", 0),
                       "offline": counts.get("offline", 0),
                       "total": len(compact),
                       "named": sum(1 for d in devices.values() if d.get("name")),
                       "subnet": subnet,
                       "gateway": gateway,
                       "scanned_at": iso(scanned_at),
                       "duration_seconds": round(duration, 1),
                       "friendly_name": "LAN devices",
                   })

    # новые устройства (ещё не объявленные) — отдельный сенсор для уведомлений
    fresh = [
        {
            "name": dev.get("name", ""),
            "mac": dev.get("mac", ""),
            "ip": dev.get("ip", ""),
            "first_seen": iso(float(dev.get("first_seen", 0))),
        }
        for dev in devices.values()
        if not dev.get("announced", True)
    ]
    ha_post(cfg["ha_url"], token, f"sensor.{prefix}_new", str(len(fresh)), {
        "devices": fresh,
        "names": ", ".join(sorted({d["name"] or d["ip"] or d["mac"] for d in fresh})),
        "friendly_name": "LAN new devices",
    })
    for dev in devices.values():
        if not dev.get("announced", True):
            dev["announced"] = True

    if cfg.get("publish_device_entities"):
        for key, dev in devices.items():
            status = dev.get("status", "offline")
            pushed = dev.get("_pushed", {})
            if pushed.get("status") == status and pushed.get("ip") == dev.get("ip") \
                    and pushed.get("name") == dev.get("name"):
                continue
            ha_post(cfg["ha_url"], token, f"sensor.{prefix}_{slugify(key)}", status, {
                "ip": dev.get("ip", ""),
                "mac": dev.get("mac", ""),
                "name": dev.get("name", ""),
                "name_source": dev.get("name_source", ""),
                "last_seen": iso(float(dev.get("last_seen", 0))),
                "ports": dev.get("ports", []),
                "friendly_name": dev.get("name") or dev.get("mac") or key,
            })
            dev["_pushed"] = {"status": status, "ip": dev.get("ip", ""),
                              "name": dev.get("name", "")}
    return sent


def print_report(state: dict[str, Any], duration: float) -> None:
    devices = state["devices"]
    order = {"online": 0, "recent": 1, "offline": 2}
    rows = sorted(devices.values(), key=lambda d: (order.get(d.get("status"), 3), d.get("ip", "")))
    print(f"\n{'STATUS':8} {'IP':15} {'MAC':17} {'ИМЯ':28} ИСТОЧНИК")
    for dev in rows:
        print(f"{dev.get('status',''):8} {dev.get('ip',''):15} {dev.get('mac',''):17} "
              f"{dev.get('name',''):28} {dev.get('name_source','')}")
    counts = {s: sum(1 for d in rows if d.get("status") == s) for s in ("online", "recent", "offline")}
    named = sum(1 for d in rows if d.get("name"))
    print(f"\nИтого: {len(rows)} устройств, онлайн {counts['online']}, "
          f"недавние {counts['recent']}, офлайн {counts['offline']}; "
          f"с именем {named}; скан {duration:.1f} c")


def run_once(cfg: dict[str, Any], state_path: Path, dry_run: bool) -> None:
    started = time.time()
    up, duration = asyncio.run(scan(cfg["subnet"], cfg["ports"], cfg["timeout"], cfg["concurrency"]))
    arp = read_arp()
    names = asyncio.run(collect_names(up, cfg))
    state = load_state(state_path)
    update_state(state, up, arp, cfg, time.time(), names)
    state["updated"] = time.time()

    if dry_run:
        print_report(state, duration)
        return

    gateway = read_gateway()
    publish(cfg, state, cfg["subnet"], gateway, started, duration)
    save_state(state_path, state)
    counts = {s: sum(1 for d in state["devices"].values() if d.get("status") == s)
              for s in ("online", "recent", "offline")}
    named = sum(1 for d in state["devices"].values() if d.get("name"))
    log(f"scan ok: {counts['online']} online / {counts['recent']} recent / "
        f"{counts['offline']} offline, с именем {named}, {duration:.1f} c")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Сканер локальной сети для Home Assistant")
    parser.add_argument("--config", type=Path, default=BASE_DIR / "config.json")
    parser.add_argument("--subnet")
    parser.add_argument("--once", action="store_true", help="один скан и выход")
    parser.add_argument("--loop", action="store_true", help="сканировать постоянно")
    parser.add_argument("--dry-run", action="store_true", help="только вывод, без HA и state")
    parser.add_argument("--interval", type=int, help="интервал в секундах для --loop")
    args = parser.parse_args(argv)

    cfg = load_config(args.config)
    if args.subnet:
        cfg["subnet"] = args.subnet
    if args.interval:
        cfg["interval_seconds"] = args.interval
    state_path = Path(cfg["state_file"])
    if not state_path.is_absolute():
        state_path = BASE_DIR / state_path

    if args.loop:
        while True:
            started = time.monotonic()
            try:
                run_once(cfg, state_path, args.dry_run)
            except (OSError, urllib.error.URLError) as exc:
                log(f"scan failed: {exc}")
            elapsed = time.monotonic() - started
            time.sleep(max(5.0, float(cfg["interval_seconds"]) - elapsed))
    else:
        run_once(cfg, state_path, args.dry_run)
    return 0


if __name__ == "__main__":
    sys.exit(main())
