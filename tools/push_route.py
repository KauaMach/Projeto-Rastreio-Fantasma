"""
Envia o route.json para o Supabase (tabela `route`), depois de validar.

    python tools/push_route.py                          # usa server/data/route.json
    python tools/push_route.py --file outro.json
    python tools/push_route.py --dry-run                # só valida

Use depois de `calibrate.py --write`, ou no primeiro setup. Também dá para editar a rota
visualmente no web/admin.html (que grava pela função save-route).
"""
import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from eta import Route  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", default=str(ROOT / "server" / "data" / "route.json"))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    data = json.loads(Path(args.file).read_text(encoding="utf-8"))
    try:
        route = Route(data)
    except (ValueError, KeyError, TypeError) as e:
        sys.exit(f"Rota inválida: {e}")
    print(f"Rota válida: {route.length:.0f} m, {len(route.stops)} paradas")
    for w in route.warnings:
        print("  aviso:", w)
    if "_aviso" in data:
        print("  aviso:", data["_aviso"])
    if args.dry_run:
        return

    import _supa
    url, s = _supa.session()
    r = s.post(f"{url}/rest/v1/route?on_conflict=id", timeout=20,
               headers={"Content-Type": "application/json", "Prefer": "resolution=merge-duplicates,return=minimal"},
               data=json.dumps({"id": 1, "data": data, "updated_at": datetime.now(timezone.utc).isoformat()}))
    _supa.check(r)
    print("Rota enviada ao Supabase. Os apps recebem a atualização em tempo real.")


if __name__ == "__main__":
    main()
