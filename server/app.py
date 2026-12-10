"""
Servidor do Fantasmão GPS.
  - Recebe posições do ESP32 (POST /api/position)
  - Descarta pontos de GPS ruins (poucos satélites, HDOP alto, saltos impossíveis)
  - Calcula ETA por parada (GET /api/eta, GET /api/state)
  - Serve o app (/) e o editor de rota (/admin.html)
  - Grava tudo em logs/AAAA-MM-DD.csv para calibração

Rodar:  uvicorn app:app --host 0.0.0.0 --port 8000
"""
import csv
import hmac
import logging
import os
import threading
import time
from datetime import datetime
from pathlib import Path

from fastapi import Body, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from eta import TZ, Route, haversine, load_route, now_local, save_route_atomic

BASE = Path(__file__).parent
ROUTE_FILE = Path(os.getenv("ROUTE_FILE", BASE / "data" / "route.json"))
LOG_DIR = Path(os.getenv("LOG_DIR", BASE / "logs"))
API_KEY = os.getenv("API_KEY", "fantasmao123")        # mesmo valor do config.h do ESP32
ADMIN_KEY = os.getenv("ADMIN_KEY", "admin123")
MIN_SATS = int(os.getenv("MIN_SATS", "4"))             # abaixo disso o ponto é descartado
MAX_HDOP = float(os.getenv("MAX_HDOP", "5"))           # acima disso o ponto é descartado
MAX_SPEED_KMH = 120.0                                  # salto mais rápido que isso = ponto errado
FORGET_AFTER_S = 1800                                  # some do app após 30 min sem dados
LOG_DIR.mkdir(parents=True, exist_ok=True)

log = logging.getLogger("uvicorn.error")
if ADMIN_KEY == "admin123":
    log.warning("ADMIN_KEY padrão em uso: defina ADMIN_KEY=... antes de expor o servidor.")

app = FastAPI(title="Fantasmão GPS")
# o app e o editor são servidos pelo próprio servidor; CORS só libera leitura
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET"], allow_headers=["*"])

route: Route = load_route(ROUTE_FILE)
vehicles: dict[str, dict] = {}
lock = threading.RLock()   # endpoints rodam em threads: protege `vehicles`, `route` e o CSV


class Fix(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    speed_kmh: float = Field(0.0, ge=0, le=400)
    course: float | None = None
    sats: int | None = None
    hdop: float | None = None
    ts: float | None = None        # epoch (s) vindo do GPS
    age_ms: int | None = Field(None, ge=0)   # há quanto tempo o ponto foi medido (relógio do ESP32)


class Payload(BaseModel):
    id: str = Field("fantasmao-1", min_length=1, max_length=40, pattern=r"^[\w.-]+$")
    fixes: list[Fix] | None = Field(None, max_length=300)   # envio em lote (buffer offline do ESP32)
    lat: float | None = Field(None, ge=-90, le=90)           # ou um ponto único
    lon: float | None = Field(None, ge=-180, le=180)
    speed_kmh: float = Field(0.0, ge=0, le=400)
    course: float | None = None
    sats: int | None = None
    hdop: float | None = None
    ts: float | None = None
    age_ms: int | None = Field(None, ge=0)


LOG_HEADER = ["ts", "vehicle", "lat", "lon", "speed_kmh", "course", "sats", "hdop",
              "s_m", "offroute_m", "gps_ts", "flag"]


def _log(vid, f: Fix, ts, s, off, flag=""):
    path = LOG_DIR / f"{datetime.fromtimestamp(ts, TZ):%Y-%m-%d}.csv"
    new = not path.exists()
    with path.open("a", newline="") as fh:
        w = csv.writer(fh)
        if new:
            w.writerow(LOG_HEADER)
        w.writerow([f"{ts:.1f}", vid, f"{f.lat:.6f}", f"{f.lon:.6f}", f"{f.speed_kmh:.1f}",
                    f.course, f.sats, f.hdop, f"{s:.1f}", f"{off:.1f}",
                    int(f.ts) if f.ts else "", flag])


def resolve_ts(f: Fix, now: float) -> float:
    """Hora do ponto no relógio do SERVIDOR. Com age_ms (firmware novo) não depende
    da hora do GPS nem do relógio do Raspberry estar certo em relação ao GPS."""
    if f.age_ms is not None and f.age_ms < 86_400_000:
        return now - f.age_ms / 1000
    if f.ts and abs(f.ts - now) <= 86400:
        return float(f.ts)
    return now


def quality_problem(f: Fix, st: dict, ts: float):
    if f.sats is not None and f.sats < MIN_SATS:
        return "poucos_sats"
    if f.hdop is not None and f.hdop > MAX_HDOP:
        return "hdop_alto"
    if st.get("lat") is not None and ts > st["ts"]:
        dist = haversine(st["lat"], st["lon"], f.lat, f.lon)
        if dist > 50 and dist / (ts - st["ts"]) * 3.6 > MAX_SPEED_KMH:
            # aceita depois de vários "saltos" seguidos: aí o errado era o ponto anterior
            if st.get("jumps", 0) < 4:
                st["jumps"] = st.get("jumps", 0) + 1
                return "salto"
    st["jumps"] = 0
    return None


def ingest(vid: str, f: Fix, now: float):
    ts = resolve_ts(f, now)
    st = vehicles.setdefault(vid, {"id": vid, "s": None, "speed_ema_kmh": 0.0, "ts": 0.0})
    st["rx"] = now                                  # recebemos algo (mesmo que descartado)
    if ts < st["ts"]:                               # ponto antigo do buffer: só loga
        s, off = route.project(f.lat, f.lon)
        _log(vid, f, ts, s, off, "antigo")
        return "antigo"
    problem = quality_problem(f, st, ts)
    if problem:
        s, off = route.project(f.lat, f.lon, st["s"])
        _log(vid, f, ts, s, off, problem)
        return problem
    # depois de uma perda de sinal o ônibus pode ter andado bastante
    dt = ts - st["ts"] if st["ts"] else 0
    s, off = route.project(f.lat, f.lon, st["s"], max_ahead=dt * 15 + 100)   # 15 m/s = 54 km/h
    alpha = 0.3
    st["speed_ema_kmh"] = alpha * f.speed_kmh + (1 - alpha) * st["speed_ema_kmh"]
    st.update(lat=f.lat, lon=f.lon, speed_kmh=f.speed_kmh, course=f.course, sats=f.sats,
              hdop=f.hdop, ts=ts, s=s, offroute_m=round(off, 1))
    _log(vid, f, ts, s, off)
    return None


def require(key, expected):
    if not hmac.compare_digest((key or "").encode(), expected.encode()):
        raise HTTPException(401, "chave inválida")


@app.post("/api/position")
def post_position(p: Payload, x_api_key: str = Header(None)):
    require(x_api_key, API_KEY)
    fixes = list(p.fixes or [])
    if p.lat is not None and p.lon is not None:
        fixes.append(Fix(lat=p.lat, lon=p.lon, speed_kmh=p.speed_kmh, course=p.course,
                         sats=p.sats, hdop=p.hdop, ts=p.ts, age_ms=p.age_ms))
    now = time.time()
    rejected = {}
    with lock:
        for f in sorted(fixes, key=lambda f: resolve_ts(f, now)):
            why = ingest(p.id, f, now)
            if why:
                rejected[why] = rejected.get(why, 0) + 1
    return {"ok": True, "received": len(fixes), "rejected": rejected}


def vehicle_status(v, now):
    age = int(now - v["ts"]) if v["ts"] else None
    if age is None or age > route.cfg["stale_after_s"]:
        if now - v.get("rx", 0) <= route.cfg["stale_after_s"]:
            return "gps fraco", age          # ESP32 está mandando, mas os pontos são ruins
        return "sem sinal", age
    if v.get("offroute_m", 0) > route.cfg["max_offroute_m"]:
        return "fora da rota", age
    return "ok", age


def _has_eta(status):
    return status in ("ok", "fora da rota")


@app.get("/api/health")
def health():
    return {"ok": True, "server_time": int(time.time()), "local_time": now_local().strftime("%H:%M:%S"),
            "vehicles": len(vehicles)}


@app.get("/api/route")
def get_route():
    with lock:
        return {**route.data, "stops": route.public_stops(), "length_m": round(route.length),
                "warnings": route.warnings}


@app.put("/api/route")
def put_route(data: dict = Body(...), x_admin_key: str = Header(None)):
    global route
    require(x_admin_key, ADMIN_KEY)
    for k in ("length_m", "warnings"):
        data.pop(k, None)
    try:
        new = Route(data)                         # valida antes de salvar
    except (ValueError, KeyError, TypeError) as e:
        raise HTTPException(400, f"rota inválida: {e}")
    with lock:
        save_route_atomic(ROUTE_FILE, data)
        route = new
        for v in vehicles.values():               # reprojeta veículos na nova rota
            if v.get("lat") is not None:
                v["s"], _ = route.project(v["lat"], v["lon"])
    return {"ok": True, "length_m": round(route.length), "warnings": route.warnings}


@app.get("/api/state")
def get_state():
    """Tudo que o app precisa: veículos + ETA de cada um para cada parada."""
    out = []
    now, local = time.time(), now_local()
    with lock:
        for vid in [k for k, v in vehicles.items() if now - v.get("rx", 0) > FORGET_AFTER_S]:
            del vehicles[vid]
        for v in vehicles.values():
            status, age = vehicle_status(v, now)
            etas = {}
            if _has_eta(status):
                for st in route.stops:
                    e = route.eta(v, st["id"], local)
                    if e:
                        etas[st["id"]] = e
            out.append({k: val for k, val in v.items() if k not in ("jumps",)}
                       | {"status": status, "age_s": age, "etas": etas})
    return {"server_time": int(now), "vehicles": out}


@app.get("/api/eta")
def get_eta(stop: str):
    now, local = time.time(), now_local()
    with lock:
        if not route.stop_by_id(stop):
            raise HTTPException(404, "parada não encontrada")
        res = []
        for v in vehicles.values():
            status, age = vehicle_status(v, now)
            e = route.eta(v, stop, local) if _has_eta(status) else None
            res.append({"vehicle": v["id"], "vehicle_status": status, "age_s": age, **(e or {})})
    return sorted(res, key=lambda r: r.get("eta_s", 1e9))


@app.get("/")
def root():
    return RedirectResponse("/index.html")


app.mount("/", StaticFiles(directory=BASE / "static"), name="static")
