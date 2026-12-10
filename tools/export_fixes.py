"""
Baixa os pontos de GPS gravados no Supabase (tabela `fixes`) para um CSV no mesmo formato
do servidor local (server/logs/AAAA-MM-DD.csv). Depois é só calibrar como sempre:

    python tools/export_fixes.py --date 2026-12-10
    python tools/calibrate.py calibrate server/logs/2026-12-10.csv

    python tools/export_fixes.py --since 2026-12-10T08:00 --until 2026-12-10T12:00 --out volta1.csv
    python tools/export_fixes.py --date 2026-12-10 --vehicle fantasmao-1

Datas e horas são no horário de Teresina (UTC-3).
"""
import argparse
import csv
import sys
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from eta import TZ  # noqa: E402

COLUMNS = ["ts", "vehicle", "lat", "lon", "speed_kmh", "course", "sats", "hdop", "s_m", "offroute_m", "gps_ts", "flag"]
PAGE = 1000


def parse_local(txt):
    for fmt in ("%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(txt, fmt).replace(tzinfo=TZ)
        except ValueError:
            pass
    sys.exit(f"Data/hora inválida: {txt!r} (use 2026-12-10 ou 2026-12-10T08:30)")


def fmt(v, nd=None):
    if v is None:
        return ""
    return f"{v:.{nd}f}" if nd is not None and isinstance(v, float) else v


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", help="um dia inteiro (AAAA-MM-DD)")
    ap.add_argument("--since", help="início (AAAA-MM-DDTHH:MM)")
    ap.add_argument("--until", help="fim (AAAA-MM-DDTHH:MM)")
    ap.add_argument("--vehicle")
    ap.add_argument("--out", help="arquivo de saída (padrão: server/logs/<data>.csv)")
    args = ap.parse_args()

    if args.date:
        start = parse_local(args.date)
        since, until = start, start + timedelta(days=1)
    elif args.since:
        since = parse_local(args.since)
        until = parse_local(args.until) if args.until else datetime.now(TZ) + timedelta(minutes=1)
    else:
        sys.exit("Informe --date AAAA-MM-DD ou --since AAAA-MM-DDTHH:MM")
    out = Path(args.out) if args.out else ROOT / "server" / "logs" / f"{since:%Y-%m-%d}.csv"

    import _supa
    url, s = _supa.session()
    params = {"select": ",".join(COLUMNS), "order": "ts.asc,id.asc", "limit": PAGE,
              "and": f"(ts.gte.{since.timestamp()},ts.lt.{until.timestamp()})"}
    if args.vehicle:
        params["vehicle"] = f"eq.{args.vehicle}"

    rows, offset = [], 0
    while True:
        r = _supa.check(s.get(f"{url}/rest/v1/fixes", params={**params, "offset": offset}, timeout=60))
        page = r.json()
        rows += page
        if len(page) < PAGE:
            break
        offset += PAGE
        print(f"\r{len(rows)} pontos...", end="", flush=True)

    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(COLUMNS)
        for r in rows:
            w.writerow([fmt(r["ts"], 1), r["vehicle"], f"{r['lat']:.6f}", f"{r['lon']:.6f}", fmt(r["speed_kmh"], 1),
                        fmt(r["course"]), fmt(r["sats"]), fmt(r["hdop"]), fmt(r["s_m"], 1), fmt(r["offroute_m"], 1),
                        fmt(r["gps_ts"]), r["flag"] or ""])
    bad = sum(1 for r in rows if r["flag"])
    print(f"\n{len(rows)} pontos ({bad} descartados pelo filtro) em {out}")
    if not rows:
        print("Nada nesse período. O horário está certo? (Teresina, UTC-3)")
    else:
        print(f"Calibrar:  python tools/calibrate.py calibrate {out}")


if __name__ == "__main__":
    main()
