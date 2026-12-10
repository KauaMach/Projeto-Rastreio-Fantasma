"""
Ferramentas pós-teste em campo (usam os logs CSV gravados pelo servidor).

1) Gerar o traçado da rota a partir de uma volta real (primeira volta do log):
     python calibrate.py build-path ../server/logs/2026-12-10.csv
   -> imprime/grava um "path" pronto para colar no route.json (--write)

2) Calibrar velocidade (geral e por trecho) e tempos de parada + medir o erro da previsão:
     python calibrate.py calibrate ../server/logs/2026-12-10.csv
     python calibrate.py calibrate ../server/logs/2026-12-10.csv --write
"""
import argparse
import csv
import json
import statistics as stats
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "server"))
from eta import TZ, Route, haversine, in_window, load_route, save_route_atomic  # noqa: E402

DEFAULT_ROUTE = Path(__file__).resolve().parent.parent / "server/data/route.json"


def read_log(path, vehicle=None):
    rows = []
    with open(path, newline="") as fh:
        for r in csv.DictReader(fh):
            if vehicle and r["vehicle"] != vehicle:
                continue
            if r.get("flag"):                       # ponto descartado pelo servidor (GPS ruim)
                continue
            rows.append({"ts": int(float(r["ts"])), "lat": float(r["lat"]), "lon": float(r["lon"]),
                         "speed": float(r["speed_kmh"] or 0)})
    rows.sort(key=lambda r: r["ts"])
    return rows


def write_route(path, data):
    Route(data)                                     # valida antes de gravar
    save_route_atomic(Path(path), data)


# ---------------------------------------------------------------- build-path
def build_path(args):
    rows = read_log(args.log, args.vehicle)
    rows = [r for r in rows if r["speed"] > 3] or rows          # ignora pontos parados
    if len(rows) < 10:
        sys.exit("Log sem pontos suficientes em movimento.")
    start = rows[0]
    path, travelled, last = [[start["lat"], start["lon"]]], 0.0, start
    for r in rows[1:]:
        d = haversine(last["lat"], last["lon"], r["lat"], r["lon"])
        if d < args.spacing:
            continue
        travelled += d
        path.append([round(r["lat"], 6), round(r["lon"], 6)])
        last = r
        if travelled > 300 and haversine(start["lat"], start["lon"], r["lat"], r["lon"]) < args.spacing * 1.5:
            break                                                # fechou uma volta
    print(f"Trajeto com {len(path)} pontos, ~{travelled:.0f} m")
    if args.write:
        data = json.loads(Path(args.route).read_text(encoding="utf-8"))
        data["path"] = path
        write_route(args.route, data)
        print("route.json atualizado. Agora reposicione as paradas no /admin.html se precisar.")
    else:
        print(json.dumps(path))


# ---------------------------------------------------------------- calibrate
def replay(route: Route, rows):
    """Reprojeta o log e devolve estados no formato que o servidor usa."""
    out, prev_s, ema = [], None, 0.0
    for r in rows:
        s, off = route.project(r["lat"], r["lon"], prev_s)
        ema = 0.3 * r["speed"] + 0.7 * ema
        out.append({**r, "s": s, "off": off, "speed_kmh": r["speed"], "speed_ema_kmh": ema})
        prev_s = s
    return out


def detect_visits(route, states, radius=30, slow=4):
    """Visitas às paradas: entrada/saída do raio da parada, e tempo parado nelas."""
    visits = []
    for st in route.stops:
        inside, t_in, still = False, 0, 0
        for a, b in zip(states, states[1:]):
            d = min(abs(a["s"] - st["s"]), route.length - abs(a["s"] - st["s"]))
            if d <= radius and not inside:
                inside, t_in, still = True, a["ts"], 0
            if inside and d <= radius and a["speed"] < slow:
                still += b["ts"] - a["ts"]
            if inside and d > radius:
                visits.append({"stop": st["id"], "arrive": t_in, "dwell": still})
                inside = False
    visits.sort(key=lambda v: v["arrive"])
    return visits


def is_peak(ts, windows):
    t = datetime.fromtimestamp(ts, TZ)
    return in_window(t.hour * 60 + t.minute, windows)


def prediction_errors(route, states, visits):
    """Compara o ETA previsto em cada instante com a chegada real à parada."""
    errs = []
    for i, stt in enumerate(states):
        if i % 5:
            continue
        for st in route.stops:
            nxt = next((v for v in visits if v["stop"] == st["id"] and v["arrive"] > stt["ts"] + 20), None)
            if not nxt:
                continue
            real = nxt["arrive"] - stt["ts"]
            pred = route.eta(stt, st["id"], datetime.fromtimestamp(stt["ts"], TZ))
            if pred and real < 1800:
                errs.append(abs(pred["eta_s"] - real))
    return sorted(errs)


def show_errors(label, errs):
    if not errs:
        print(f"{label}: sem comparações suficientes")
        return
    print(f"{label}: média {stats.mean(errs)/60:.2f} min | mediana {stats.median(errs)/60:.2f} min | "
          f"p90 {errs[int(.9*len(errs))]/60:.2f} min ({len(errs)} comparações)")


def next_stop(route, s):
    return min(route.stops, key=lambda o: route.ahead_dist(s, o["s"]) or route.length)


def calibrate(args):
    route = load_route(args.route)
    rows = read_log(args.log, args.vehicle)
    if len(rows) < 20:
        sys.exit("Log curto demais.")
    states = replay(route, rows)
    visits = detect_visits(route, states)

    # velocidade em movimento (exclui tempo parado), geral e por trecho entre paradas
    dist = tmove = 0.0
    seg = {}                                  # id da parada no fim do trecho -> [m, s]
    for a, b in zip(states, states[1:]):
        dt = b["ts"] - a["ts"]
        ds = route.ahead_dist(a["s"], b["s"])
        if 0 < dt < 30 and ds < 300 and (a["speed"] >= 4 or b["speed"] >= 4):
            dist += ds
            tmove += dt
            acc = seg.setdefault(next_stop(route, a["s"])["id"], [0.0, 0.0])
            acc[0] += ds
            acc[1] += dt
    cruise = dist / tmove * 3.6 if tmove else route.cfg["cruise_speed_kmh"]

    print(f"\nPontos: {len(rows)} | visitas a paradas: {len(visits)}")
    print(f"Velocidade média em movimento: {cruise:.1f} km/h (atual na config: {route.cfg['cruise_speed_kmh']})")

    by_stop = {}
    for v in visits:
        by_stop.setdefault(v["stop"], []).append(v)
    normal = [v["dwell"] for v in visits if not route.stop_by_id(v["stop"]).get("critical")]
    base = stats.median(normal) if normal else route.cfg["default_dwell_s"]

    suggestions = {}
    print(f"\n{'parada':<28}{'visitas':>8}{'parado méd.(s)':>16}{'pico (s)':>10}{'vel. chegada':>14}")
    for st in route.stops:
        sug = {}
        m, s = seg.get(st["id"], (0, 0))
        if m >= 100 and s >= 20:              # dados suficientes para o trecho
            sug["approach_speed_kmh"] = round(m / s * 3.6, 1)
        vel = f"{sug['approach_speed_kmh']:.1f} km/h" if "approach_speed_kmh" in sug else "-"
        vs = by_stop.get(st["id"], [])
        if not vs:
            print(f"{st['name']:<28}{0:>8}{'-':>16}{'-':>10}{vel:>14}")
            if sug:
                suggestions[st["id"]] = sug
            continue
        mean = stats.mean(v["dwell"] for v in vs)
        windows = st["_peak"]
        peak = [v["dwell"] for v in vs if is_peak(v["arrive"], windows)]
        off = [v["dwell"] for v in vs if not is_peak(v["arrive"], windows)]
        pk = f"{stats.mean(peak):.0f}" if peak else "-"
        print(f"{st['name']:<28}{len(vs):>8}{mean:>16.0f}{pk:>10}{vel:>14}")
        if st.get("critical"):
            sug["dwell_s"] = round(base)
            sug["extra_s"] = max(0, round((stats.mean(off) if off else mean) - base))
            if peak and off:
                sug["peak_extra_s"] = max(0, round(stats.mean(peak) - stats.mean(off)))
        else:
            sug["dwell_s"] = round(mean)
        suggestions[st["id"]] = sug

    # erro da previsão com a rota atual e com os valores sugeridos
    data = json.loads(Path(args.route).read_text(encoding="utf-8"))
    data.setdefault("config", {})["cruise_speed_kmh"] = round(cruise, 1)
    for st in data["stops"]:
        st.update(suggestions.get(st["id"], {}))
    calibrated = Route(data)
    print()
    show_errors("Erro da previsão com a rota ATUAL      ", prediction_errors(route, states, visits))
    show_errors("Erro da previsão com os valores SUGERIDOS", prediction_errors(
        calibrated, replay(calibrated, rows), visits))
    print("  (o 2º número usa o mesmo log da calibração: é otimista. Valide numa volta nova.)")

    if args.write:
        write_route(args.route, data)
        print("\nroute.json atualizado com os valores calibrados. Reinicie o servidor.")
    else:
        print("\nSugestões:", json.dumps(suggestions, ensure_ascii=False))
        print("Use --write para gravar no route.json.")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("build-path", "calibrate"):
        p = sub.add_parser(name)
        p.add_argument("log")
        p.add_argument("--route", default=str(DEFAULT_ROUTE))
        p.add_argument("--vehicle", default=None)
        p.add_argument("--write", action="store_true")
        if name == "build-path":
            p.add_argument("--spacing", type=float, default=25, help="metros entre pontos")
    args = ap.parse_args()
    build_path(args) if args.cmd == "build-path" else calibrate(args)


if __name__ == "__main__":
    main()
