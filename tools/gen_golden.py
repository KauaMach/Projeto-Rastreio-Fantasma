"""
Gera shared/golden.json: casos de teste com as respostas REAIS do Python
(server/eta.py e a ingestão de server/app.py). O JavaScript em shared/ precisa
devolver o mesmo (veja shared/eta.test.js e shared/ingest-core.test.js).

    python tools/gen_golden.py

Rode de novo sempre que mudar a lógica em server/eta.py ou server/app.py.
"""
import copy
import json
import math
import os
import random
import sys
import tempfile
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
os.environ["LOG_DIR"] = tempfile.mkdtemp(prefix="fantasmao-golden-")   # não polui server/logs
os.environ.setdefault("API_KEY", "x")
sys.path.insert(0, str(ROOT / "server"))

import app as server          # noqa: E402
from eta import TZ, Route     # noqa: E402

rnd = random.Random(42)
BASE_NOW = 1_800_000_000      # epoch fixo => resultados reprodutíveis


def point_at(route, s):
    s %= route.length
    for i in range(len(route.cum) - 1):
        if route.cum[i + 1] >= s:
            seg = route.cum[i + 1] - route.cum[i] or 1
            t = (s - route.cum[i]) / seg
            (la, lo), (lb, lob) = route.path[i], route.path[i + 1]
            return la + t * (lb - la), lo + t * (lob - lo)
    return route.path[-1]


def noisy(route, s, sigma_m):
    lat, lon = point_at(route, s)
    return lat + rnd.gauss(0, sigma_m) / 111_000, lon + rnd.gauss(0, sigma_m) / 111_000


# ---------------------------------------------------------------- rotas de teste
def route_a():
    return json.loads((ROOT / "tests/fixtures/route_teste.json").read_text(encoding="utf-8"))


def route_b():
    """Rota A com velocidades por trecho, config diferente e janela de pico própria."""
    d = route_a()
    d["config"].update(cruise_speed_kmh=15, min_speed_kmh=6, default_dwell_s=10, max_offroute_m=60)
    for i, st in enumerate(d["stops"]):
        st["approach_speed_kmh"] = 12 + 3 * i
    d["stops"][1]["critical"] = True
    d["stops"][1]["peak_windows"] = [["07:00", "08:30"]]
    return d


def route_c():
    """Ida e volta pela MESMA rua (12 m de distância): testa a desambiguação da projeção."""
    lat0, lon0 = -5.0500, -42.7900
    dlon = 50 / (111_320 * math.cos(math.radians(lat0)))
    off = 12 / 111_000
    out = [[lat0, lon0 + i * dlon] for i in range(9)]
    back = [[lat0 + off, lon0 + i * dlon] for i in reversed(range(9))]
    path = [[round(a, 6), round(b, 6)] for a, b in out + back]
    return {
        "name": "ida e volta", "config": {"cruise_speed_kmh": 20},
        "path": path,
        "stops": [
            {"id": "ida", "name": "Ida", "lat": lat0 + 1e-5, "lon": lon0 + 3 * dlon, "dwell_s": 12},
            {"id": "volta", "name": "Volta", "lat": lat0 + off, "lon": lon0 + 5 * dlon, "dwell_s": 12,
             "critical": True, "extra_s": 20, "peak_extra_s": 30},
        ],
    }


def invalid_routes():
    base = route_a()

    def mod(fn):
        d = copy.deepcopy(base)
        fn(d)
        return d
    cases = {
        "path curto": mod(lambda d: d.update(path=d["path"][:2])),
        "path nao lista": mod(lambda d: d.update(path="x")),
        "ponto invalido": mod(lambda d: d["path"].__setitem__(1, [1])),
        "latitude fora": mod(lambda d: d["path"].__setitem__(1, [95, 0])),
        "coordenada texto": mod(lambda d: d["path"].__setitem__(1, ["a", "b"])),
        "sem paradas": mod(lambda d: d.update(stops=[])),
        "id repetido": mod(lambda d: d["stops"][1].update(id=d["stops"][0]["id"])),
        "parada sem id": mod(lambda d: d["stops"][0].pop("id")),
        "dwell negativo": mod(lambda d: d["stops"][0].update(dwell_s=-5)),
        "pico invalido": mod(lambda d: d["config"].update(peak_windows=[["25:00", "26:00"]])),
        "pico formato": mod(lambda d: d["config"].update(peak_windows=[["11:00"]])),
        "cruise zero": mod(lambda d: d["config"].update(cruise_speed_kmh=0)),
        "config nao objeto": mod(lambda d: d.update(config=[1])),
        "trajeto minusculo": mod(lambda d: d.update(path=[[0, 0], [0.000001, 0], [0, 0.000001]])),
        "approach negativa": mod(lambda d: d["stops"][0].update(approach_speed_kmh=-1)),
    }
    out = []
    for name, data in cases.items():
        try:
            Route(data)
        except (ValueError, KeyError, TypeError):
            out.append({"name": name, "data": data})
        else:
            print(f"  aviso: caso inválido '{name}' foi aceito pelo Python; ignorado", file=sys.stderr)
    return out


# ---------------------------------------------------------------- casos
def local_ms(h, m):
    return int(datetime(2026, 12, 10, h, m, tzinfo=TZ).timestamp() * 1000)


def projection_cases(route):
    out, s, prev = [], rnd.uniform(0, route.length), None
    for k in range(160):
        s += rnd.uniform(0, 60) if rnd.random() < 0.9 else rnd.uniform(200, 900)
        lat, lon = noisy(route, s, rnd.choice([2, 8, 25]))
        max_ahead = rnd.choice([400.0, 150.0, 1200.0])
        if k % 17 == 0:
            prev = None
        res_s, res_d = route.project(lat, lon, prev, max_ahead) if prev is not None else route.project(lat, lon)
        out.append({"lat": lat, "lon": lon, "prev_s": prev, "max_ahead": max_ahead, "s": res_s, "d": res_d})
        prev = res_s
    return out


def eta_cases(route):
    out = []
    states = []
    for _ in range(25):
        states.append({"s": rnd.uniform(0, route.length), "speed_kmh": rnd.choice([0, 3, 12, 25]),
                       "speed_ema_kmh": rnd.uniform(0, 30)})
    for st in route.stops:                                   # parado em cima e logo depois da parada
        # 0,5 m antes da parada (exatamente em cima, 1e-13 de ruído viraria "uma volta inteira")
        states.append({"s": (st["s"] - 0.5) % route.length, "speed_kmh": 0, "speed_ema_kmh": 0})
        states.append({"s": (st["s"] + 8) % route.length, "speed_kmh": 2, "speed_ema_kmh": 1})
        states.append({"s": (st["s"] - 10) % route.length, "speed_kmh": 18, "speed_ema_kmh": 18})
    for v in states:
        for st in route.stops:
            for now_ms in (local_ms(8, 0), local_ms(12, 0), local_ms(18, 0), local_ms(23, 59), local_ms(7, 45)):
                e = route.eta(v, st["id"], datetime.fromtimestamp(now_ms / 1000, TZ))
                out.append({"v": v, "stop": st["id"], "now_ms": now_ms, "eta": e})
    out.append({"v": {"s": None}, "stop": route.stops[0]["id"], "now_ms": local_ms(12, 0), "eta": None})
    out.append({"v": {"s": 10.0}, "stop": "nao-existe", "now_ms": local_ms(12, 0), "eta": None})
    return out


FIX_KEYS = ("lat", "lon", "speed_kmh", "course", "sats", "hdop", "ts", "age_ms")
STATE_KEYS = ("s", "offroute_m", "speed_ema_kmh", "ts", "lat", "lon", "speed_kmh", "sats", "hdop", "rx")


def snap(st):
    d = {k: st.get(k) for k in STATE_KEYS}
    d["jumps"] = st.get("jumps", 0)
    return d


def make_fix(route, s, now, kind):
    """Um ponto do ESP32 (normal ou defeituoso)."""
    lat, lon = noisy(route, s, 3)
    f = dict(lat=lat, lon=lon, speed_kmh=round(rnd.choice([0, 8, 18, 22]) + rnd.random(), 1),
             course=rnd.choice([None, 90.0, 270.0]), sats=rnd.randint(6, 11), hdop=round(rnd.uniform(0.8, 2), 1),
             ts=None, age_ms=None)
    how = rnd.choice(["age", "ts", "none"])
    if how == "age":
        f["age_ms"] = rnd.randint(0, 6000)
    elif how == "ts":
        f["ts"] = float(int(now - rnd.randint(0, 6)))
    if kind == "sats":
        f["sats"] = 3
    elif kind == "hdop":
        f["hdop"] = 9.9
    elif kind == "jump":
        f["lat"] += 500 / 111_000
    elif kind == "old":
        f["age_ms"], f["ts"] = None, float(int(now - 4000))
    elif kind == "badts":
        f["age_ms"], f["ts"] = None, 12345.0
    return f


def ingest_sequence(route, n, glitch_rate):
    server.route = route
    server.vehicles.clear()
    s, now, steps = rnd.uniform(0, route.length), BASE_NOW, []
    jump_burst = 0
    for k in range(n):
        now += rnd.choice([30, 30, 30, 5, 95, 240])           # 240 s = perda de sinal
        s += rnd.uniform(0, 250)
        kind = "ok"
        if jump_burst:
            kind, jump_burst = "jump", jump_burst - 1
        elif rnd.random() < glitch_rate:
            kind = rnd.choice(["sats", "hdop", "jump", "old", "badts"])
            if kind == "jump":
                jump_burst = rnd.choice([0, 0, 5])             # rajada longa: o servidor deve aceitar
        f = make_fix(route, s, now, kind)
        flag = server.ingest("v1", server.Fix(**f), now)
        st = server.vehicles["v1"]
        status = []
        for dt in (0, 100, 400):
            stt, age = server.vehicle_status(st, now + dt)
            status.append({"now": now + dt, "status": stt, "age": age})
        steps.append({"now": now, "fix": f, "flag": flag, "state": snap(st), "status": status})
    return steps


def batch_cases(route, n):
    out = []
    for _ in range(n):
        server.route = route
        server.vehicles.clear()
        now = BASE_NOW + rnd.randint(0, 10_000)
        s = rnd.uniform(0, route.length)
        server.ingest("v1", server.Fix(**make_fix(route, s, now, "ok")), now)      # estado anterior
        prev = copy.deepcopy(server.vehicles["v1"])
        now += 30
        fixes = []
        for _i in range(rnd.randint(3, 8)):
            s += rnd.uniform(10, 80)
            fixes.append(make_fix(route, s, now, rnd.choice(["ok", "ok", "ok", "sats", "jump", "old"])))
        rnd.shuffle(fixes)
        rejected = {}
        for f in sorted(fixes, key=lambda f: server.resolve_ts(server.Fix(**f), now)):
            why = server.ingest("v1", server.Fix(**f), now)
            if why:
                rejected[why] = rejected.get(why, 0) + 1
        out.append({"prev": prev, "now": now, "fixes": fixes, "state": snap(server.vehicles["v1"]),
                    "rejected": rejected})
    return out


def main():
    routes = []
    for name, data in (("A (rota do projeto)", route_a()), ("B (por trecho)", route_b()),
                       ("C (ida e volta)", route_c())):
        r = Route(data)
        print(f"rota {name}: {r.length:.0f} m, {len(r.stops)} paradas")
        routes.append({
            "name": name, "data": data,
            "expect": {"length": r.length, "cum": r.cum,
                       "stops": [{"id": s["id"], "s": s["s"], "offroute_m": s["offroute_m"]} for s in r.stops],
                       "warnings": r.warnings},
            "projections": projection_cases(r),
            "etas": eta_cases(r),
            "ingest": [ingest_sequence(r, 70, 0.0), ingest_sequence(r, 90, 0.25)],
            "batches": batch_cases(r, 12),
        })
    golden = {"base_now": BASE_NOW, "routes": routes, "invalid_routes": invalid_routes()}
    out = ROOT / "shared" / "golden.json"
    out.write_text(json.dumps(golden, ensure_ascii=False), encoding="utf-8")
    n_eta = sum(len(r["etas"]) for r in routes)
    print(f"gravado {out.relative_to(ROOT)} ({out.stat().st_size // 1024} KB): {n_eta} ETAs, "
          f"{sum(len(r['projections']) for r in routes)} projeções, {len(golden['invalid_routes'])} rotas inválidas")


if __name__ == "__main__":
    main()
