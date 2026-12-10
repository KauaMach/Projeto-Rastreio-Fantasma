"""Configuração dos testes: o servidor grava logs e a rota em pastas temporárias (nunca em server/)."""
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_tmp = Path(tempfile.mkdtemp(prefix="fantasmao-tests-"))
shutil.copy(ROOT / "tests" / "fixtures" / "route_teste.json", _tmp / "route.json")
os.environ["LOG_DIR"] = str(_tmp / "logs")
os.environ["ROUTE_FILE"] = str(_tmp / "route.json")
os.environ["API_KEY"] = "chave-teste"
os.environ["ADMIN_KEY"] = "admin-teste"
sys.path.insert(0, str(ROOT / "server"))

import pytest  # noqa: E402


@pytest.fixture(scope="session")
def tmp_dir():
    return _tmp


@pytest.fixture()
def route_data():
    return json.loads((ROOT / "tests" / "fixtures" / "route_teste.json").read_text(encoding="utf-8"))
