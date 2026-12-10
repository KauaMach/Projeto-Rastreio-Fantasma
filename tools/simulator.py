"""
Simula o ESP32: percorre a rota, para nas paradas (mais tempo nas críticas)
e envia posições com ruído de GPS para o servidor. Serve para testar o app
antes do hardware estar pronto.

  python simulator.py                       # tempo real
  python simulator.py --speedup 5           # 5x mais rápido
  python simulator.py --laps 1 --url http://IP:8000
  python simulator.py --glitches            # injeta pontos ruins (testa o filtro do servidor)

  # contra o Supabase (nuvem):
  python simulator.py --url https://SEU-PROJETO.supabase.co --path /functions/v1/ingest --key SUA_INGEST_KEY
"""
import argparse
import math
import random
import sys
import time
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "server"))
from eta import load_route  # noqa: E402


def point_at(route, s):
    s %= route.length
    for i in range(len(route.cum) - 1):
        if route.cum[i + 1] >= s:
            seg = route.cum[i + 1] - route.cum[i] or 1
            t = (s - route.cum[i]) / seg
            (la, lo), (lb, lob) = route.path[i], route.path[i + 1]
            return la + t * (lb - la), lo + t * (lob - lo)
    return route.path[-1]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8000")
    ap.add_argument("--key", default="fantasmao123", help="API_KEY (local) ou INGEST_KEY (Supabase)")
    ap.add_argument("--path", default="/api/position", help="caminho do endpoint (Supabase: /functions/v1/ingest)")
    ap.add_argument("--id", default="fantasmao-1")
    ap.add_argument("--route", default=str(Path(__file__).resolve().parent.parent / "server/data/route.json"))
    ap.add_argument("--speed", type=float, default=20, help="velocidade de cruzeiro km/h")
    ap.add_argument("--speedup", type=float, default=1.0)
    ap.add_argument("--laps", type=int, default=0, help="0 = infinito")
    ap.add_argument("--interval", type=float, default=30.0, help="segundos entre envios (igual ao ESP32)")
    ap.add_argument("--fake-clock", action="store_true",
                    help="envia horário simulado mesmo acelerado (gera log útil p/ testar a calibração)")
    ap.add_argument("--glitches", action="store_true",
                    help="~5%% dos pontos com poucos satélites ou saltando 500 m (o servidor deve descartar)")
    args = ap.parse_args()

    route = load_route(args.route)
    s, lap, t_sim = 0.0, 0, time.time()
    stops = sorted(route.stops, key=lambda x: x["s"])
    next_i = 0
    print(f"Rota {route.length:.0f} m, {len(stops)} paradas. Enviando para {args.url}")

    while args.laps == 0 or lap < args.laps:
        dt = args.interval
        target = stops[next_i]["s"] if stops else None
        v = max(5.0, random.gauss(args.speed, 3)) / 3.6
        step = v * dt
        dwell = 0
        if target is not None and 0 <= (target - s) % route.length <= step:
            step = (target - s) % route.length
            st = stops[next_i]
            dwell = st.get("dwell_s", 15) + (st.get("extra_s", 30) if st.get("critical") else 0)
            dwell *= random.uniform(0.7, 1.4)
            next_i = (next_i + 1) % len(stops)
        prev = s
        s = (s + step) % route.length
        if s < prev:
            lap += 1

        def send(speed_kmh):
            lat, lon = point_at(route, s)
            lat += random.gauss(0, 3) / 111_000          # ~3 m de ruído
            lon += random.gauss(0, 3) / 111_000
            body = {"id": args.id, "lat": lat, "lon": lon, "speed_kmh": round(speed_kmh, 1),
                    "sats": random.randint(7, 11), "hdop": 1.1}
            if args.glitches and random.random() < 0.05:
                if random.random() < 0.5:
                    body.update(sats=3, hdop=9.9)
                else:
                    body["lat"] += 500 / 111_000                 # salto de ~500 m
            if args.speedup == 1 or args.fake_clock:          # acelerado: deixa o servidor carimbar a hora
                body["ts"] = int(t_sim)
            try:
                r = requests.post(args.url.rstrip("/") + args.path, json=body,
                                  headers={"X-API-Key": args.key}, timeout=3)
                if r.status_code != 200:
                    print(f"\nservidor respondeu {r.status_code}: {r.text[:200]}")
                elif r.json().get("rejected"):
                    print(f"\n  descartado pelo servidor: {r.json()['rejected']}")
            except requests.RequestException as e:
                print("falha no envio:", e)

        t_sim += dt
        send(v * 3.6)
        time.sleep(dt / args.speedup)
        while dwell > 0:                                  # parado na parada
            t_sim += dt
            dwell -= dt
            send(0)
            time.sleep(dt / args.speedup)
        print(f"\rs={s:6.0f} m  volta={lap}", end="", flush=True)


if __name__ == "__main__":
    main()
