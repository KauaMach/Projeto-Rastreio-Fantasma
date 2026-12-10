"""
Lógica de rota e previsão de chegada (ETA) do Fantasmão.

Ideia:
1. A rota é uma linha fechada (circular) definida em data/route.json.
2. Cada posição do GPS é "projetada" na rota -> vira uma distância percorrida s (m).
3. ETA até uma parada = soma, trecho a trecho, de distância / velocidade do trecho
                        + tempo parado nas paradas intermediárias
                        + tempo extra das paradas críticas (CCN, RU...).
"""
import json
import math
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

R_EARTH = 6371000.0

# Fuso de Teresina (UTC-3, sem horário de verão). Fixo para não depender do
# relógio/fuso do notebook ou Raspberry (que muitas vezes vem em UTC).
try:
    from zoneinfo import ZoneInfo
    TZ = ZoneInfo(os.getenv("FANTASMAO_TZ", "America/Fortaleza"))
except Exception:                                   # Windows sem o pacote tzdata
    TZ = timezone(timedelta(hours=-3), "BRT")


def now_local() -> datetime:
    return datetime.now(TZ)


def haversine(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R_EARTH * math.asin(math.sqrt(a))


def _hm(txt) -> int:
    """'11:30' -> minutos desde 00:00 (aceita '9:00')."""
    h, m = str(txt).strip().split(":")
    h, m = int(h), int(m)
    if not (0 <= h <= 23 and 0 <= m <= 59):
        raise ValueError(f"horário inválido: {txt!r}")
    return h * 60 + m


def _parse_windows(windows):
    out = []
    for w in windows or []:
        if not isinstance(w, (list, tuple)) or len(w) != 2:
            raise ValueError(f"janela de pico inválida: {w!r} (use [\"11:00\", \"13:30\"])")
        out.append((_hm(w[0]), _hm(w[1])))
    return out


def in_window(minute_of_day: int, windows) -> bool:
    return any(a <= minute_of_day <= b for a, b in windows)


def _num(v, what):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise ValueError(f"{what} deve ser um número")
    return float(v)


def _latlon(lat, lon, what):
    lat, lon = _num(lat, f"{what}: lat"), _num(lon, f"{what}: lon")
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ValueError(f"{what}: coordenada fora do intervalo")
    return lat, lon


class Route:
    def __init__(self, data: dict):
        if not isinstance(data, dict):
            raise ValueError("a rota deve ser um objeto JSON")
        self.data = data
        self.name = data.get("name", "Rota")

        raw_path = data.get("path")
        if not isinstance(raw_path, list) or len(raw_path) < 3:
            raise ValueError("'path' precisa de pelo menos 3 pontos [lat, lon]")
        self.path = []
        for i, p in enumerate(raw_path):
            if not isinstance(p, (list, tuple)) or len(p) != 2:
                raise ValueError(f"path[{i}] deve ser [lat, lon]")
            self.path.append(_latlon(p[0], p[1], f"path[{i}]"))
        if self.path[0] != self.path[-1]:          # fecha o circuito
            self.path.append(self.path[0])

        cfg = data.get("config", {}) or {}
        if not isinstance(cfg, dict):
            raise ValueError("'config' deve ser um objeto")
        self.cfg = {
            "cruise_speed_kmh": 18.0,   # velocidade média histórica (calibrada)
            "min_speed_kmh": 8.0,       # piso para evitar ETA infinito
            "default_dwell_s": 15,      # tempo parado numa parada comum
            "stale_after_s": 90,        # sem dados há mais que isso = sinal perdido (envio a cada 30 s)
            "max_offroute_m": 80,       # acima disso = fora da rota
            "peak_windows": [["11:00", "13:30"], ["17:30", "19:00"]],
            **cfg,
        }
        for k in ("cruise_speed_kmh", "min_speed_kmh", "default_dwell_s", "stale_after_s", "max_offroute_m"):
            if _num(self.cfg[k], f"config.{k}") < 0:
                raise ValueError(f"config.{k} não pode ser negativo")
        if self.cfg["cruise_speed_kmh"] <= 0:
            raise ValueError("config.cruise_speed_kmh deve ser maior que zero")
        self.peak = _parse_windows(self.cfg["peak_windows"])

        # referência local para converter lat/lon em metros (equiretangular)
        self.lat0 = self.path[0][0]
        self.kx = math.cos(math.radians(self.lat0)) * math.pi / 180 * R_EARTH
        self.ky = math.pi / 180 * R_EARTH
        self.xy = [self._to_xy(lat, lon) for lat, lon in self.path]
        self.cum = [0.0]
        for i in range(1, len(self.xy)):
            self.cum.append(self.cum[-1] + math.dist(self.xy[i - 1], self.xy[i]))
        self.length = self.cum[-1]
        if self.length < 50:
            raise ValueError("o trajeto é curto demais (< 50 m)")

        raw_stops = data.get("stops", [])
        if not isinstance(raw_stops, list) or not raw_stops:
            raise ValueError("'stops' precisa ter pelo menos uma parada")
        self.stops, ids, self.warnings = [], set(), []
        for i, st in enumerate(raw_stops):
            if not isinstance(st, dict):
                raise ValueError(f"stops[{i}] deve ser um objeto")
            sid = st.get("id")
            if not isinstance(sid, str) or not sid.strip():
                raise ValueError(f"stops[{i}] sem 'id'")
            if sid in ids:
                raise ValueError(f"id de parada repetido: {sid!r}")
            ids.add(sid)
            _latlon(st.get("lat"), st.get("lon"), f"parada {sid}")
            for k in ("dwell_s", "extra_s", "peak_extra_s", "approach_speed_kmh"):
                if k in st and _num(st[k], f"parada {sid}: {k}") < 0:
                    raise ValueError(f"parada {sid}: {k} não pode ser negativo")
            peak = _parse_windows(st["peak_windows"]) if "peak_windows" in st else self.peak
            s, off = self._project_global(st["lat"], st["lon"])
            if off > self.cfg["max_offroute_m"]:
                self.warnings.append(f"parada {sid} está a {off:.0f} m do trajeto")
            self.stops.append({**st, "name": st.get("name") or sid, "s": s, "offroute_m": round(off, 1),
                               "_peak": peak})
        self.stops.sort(key=lambda x: x["s"])

    # ---------- geometria ----------
    def _to_xy(self, lat, lon):
        return ((lon - self.path[0][1]) * self.kx, (lat - self.lat0) * self.ky)

    def _candidates(self, lat, lon):
        px, py = self._to_xy(lat, lon)
        out = []
        for i in range(len(self.xy) - 1):
            (ax, ay), (bx, by) = self.xy[i], self.xy[i + 1]
            dx, dy = bx - ax, by - ay
            seg2 = dx * dx + dy * dy
            t = 0.0 if seg2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / seg2))
            qx, qy = ax + t * dx, ay + t * dy
            out.append((math.hypot(px - qx, py - qy), (self.cum[i] + t * math.sqrt(seg2)) % self.length))
        return out

    def _project_global(self, lat, lon):
        d, s = min(self._candidates(lat, lon))
        return s, d

    def project(self, lat, lon, prev_s=None, max_ahead=400.0):
        """Projeta na rota. Usa a posição anterior para desambiguar trechos que
        passam perto um do outro (ida e volta pela mesma avenida).
        max_ahead: quanto o ônibus pode ter andado desde o último ponto (m);
        o servidor aumenta esse valor depois de uma perda de sinal."""
        cands = self._candidates(lat, lon)
        best_d, best_s = min(cands)
        if prev_s is None:
            return best_s, best_d
        near = [(d, s) for d, s in cands if d <= max(best_d + 15, 35)]

        def forward(s):
            f = (s - prev_s) % self.length
            return 0.0 if f > self.length - 30 else f   # pequeno recuo = ruído do GPS
        # 1) escolhe o TRECHO: o candidato próximo que está logo "à frente" da última posição
        _, _, s0 = min((forward(s), d, s) for d, s in near)
        # 2) dentro desse trecho (até 60 m ao longo do trajeto) fica o ponto mais próximo do GPS.
        #    Sem isso, o fim do segmento vizinho (preso no vértice) ganharia e o s sairia até ~35 m atrás.
        same = [(d, s) for d, s in near if min(abs(s - s0), self.length - abs(s - s0)) <= 60]
        d, s = min(same)
        if forward(s) <= max(max_ahead, 400.0):
            return s, d
        return best_s, best_d

    def ahead_dist(self, s_from, s_to):
        return (s_to - s_from) % self.length

    # ---------- ETA ----------
    def stop_by_id(self, stop_id):
        return next((st for st in self.stops if st["id"] == stop_id), None)

    def public_stops(self):
        return [{k: v for k, v in st.items() if not k.startswith("_")} for st in self.stops]

    def stop_delay(self, st, minute_of_day):
        """Tempo parado previsto numa parada (s). Paradas críticas somam extra,
        e um extra maior em horário de pico (ex.: almoço no RU)."""
        delay = st.get("dwell_s", self.cfg["default_dwell_s"])
        if st.get("critical"):
            delay += st.get("extra_s", 30)
            if in_window(minute_of_day, st["_peak"]):
                delay += st.get("peak_extra_s", 45)
        return delay

    def eta(self, vstate: dict, stop_id: str, now: datetime | None = None):
        now = (now or now_local()).astimezone(TZ)
        minute = now.hour * 60 + now.minute
        st = self.stop_by_id(stop_id)
        if st is None or vstate.get("s") is None:
            return None
        s0 = vstate["s"]
        d = self.ahead_dist(s0, st["s"])
        if d < 20 and vstate.get("speed_kmh", 0) < 5:
            return {"stop_id": stop_id, "distance_m": 0, "eta_s": 0, "eta_min": 0,
                    "stops_before": [], "status": "na parada"}

        cruise = self.cfg["cruise_speed_kmh"]
        vmin = self.cfg["min_speed_kmh"]
        cur = vstate.get("speed_ema_kmh", 0.0)

        # percorre os trechos entre paradas na ordem em que o ônibus vai passar.
        # Cada trecho usa a velocidade calibrada dele (approach_speed_kmh da parada
        # no fim do trecho) ou a média geral. A velocidade atual só pesa no trecho
        # em que o ônibus está, e só quando ele está andando.
        ordered = sorted(self.stops, key=lambda o: self.ahead_dist(s0, o["s"]))
        t, done, between, first = 0.0, 0.0, [], True
        for o in ordered:
            dd = self.ahead_dist(s0, o["s"])
            if o["id"] != stop_id and dd >= d:
                continue
            hist = o.get("approach_speed_kmh", cruise)
            v_kmh = 0.6 * hist + 0.4 * cur if first and cur > 5 else hist
            t += (dd - done) / (max(v_kmh, vmin) / 3.6)
            done, first = dd, False
            if o["id"] == stop_id:
                break
            if dd > 15:                                # a parada onde ele já está não conta
                t += self.stop_delay(o, minute)
                between.append(o["id"])
        return {
            "stop_id": stop_id,
            "distance_m": round(d),
            "eta_s": round(t),
            "eta_min": max(1, round(t / 60)) if t >= 30 else 0,
            "stops_before": between,
            "status": "a caminho",
        }


def load_route(path: Path) -> Route:
    return Route(json.loads(Path(path).read_text(encoding="utf-8")))


def save_route_atomic(path: Path, data: dict):
    """Grava sem risco de deixar o arquivo pela metade se o servidor cair."""
    path = Path(path)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)
