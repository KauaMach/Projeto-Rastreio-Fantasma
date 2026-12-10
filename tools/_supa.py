"""Acesso ao Supabase (PostgREST) para as ferramentas de linha de comando.

Lê SUPABASE_URL e SUPABASE_SERVICE_KEY do ambiente ou de um arquivo `.env`
(na raiz do projeto ou em tools/). A service_role key é SECRETA: ela ignora a
segurança do banco. Nunca ponha no app, no web nem no git (.env está no .gitignore).
"""
import os
import sys
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent


def _load_env():
    for f in (ROOT / ".env", ROOT / "tools" / ".env"):
        if not f.is_file():
            continue
        for line in f.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def credentials():
    _load_env()
    url = os.getenv("SUPABASE_URL", "").rstrip("/")
    key = os.getenv("SUPABASE_SERVICE_KEY", "")
    if not url or not key:
        sys.exit("Defina SUPABASE_URL e SUPABASE_SERVICE_KEY (ambiente ou arquivo .env na raiz do projeto).\n"
                 "Painel do Supabase > Project Settings > API (use a chave 'service_role', a secreta).")
    if not url.startswith(("https://", "http://127.0.0.1", "http://localhost")):
        sys.exit(f"SUPABASE_URL deve começar com https:// (recebi: {url})")
    return url, key


def session():
    url, key = credentials()
    s = requests.Session()
    s.headers.update({"apikey": key, "Authorization": f"Bearer {key}"})
    return url, s


def check(resp):
    if resp.ok:
        return resp
    hint = ""
    if resp.status_code in (401, 403):
        hint = "\n  -> confira a SUPABASE_SERVICE_KEY (chave 'service_role')."
    elif resp.status_code == 404:
        hint = "\n  -> as tabelas existem? rode `supabase db push` (veja docs/SUPABASE.md)."
    sys.exit(f"Supabase respondeu {resp.status_code}: {resp.text[:300]}{hint}")
