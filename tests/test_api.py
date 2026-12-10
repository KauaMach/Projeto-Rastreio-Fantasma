"""Testes da API do servidor local (FastAPI): autenticação, filtro de GPS, estado, rota."""
import json
import time

import pytest
from fastapi.testclient import TestClient

import app as server

KEY = {"X-API-Key": "chave-teste"}
ADMIN = {"X-Admin-Key": "admin-teste"}


@pytest.fixture()
def client(tmp_dir, route_data):
    server.vehicles.clear()
    server.route = server.Route(route_data)
    return TestClient(server.app)


def fix(route, s, **kw):
    from tests_helpers import point_at
    lat, lon = point_at(route, s)
    return {"lat": lat, "lon": lon, "speed_kmh": 18.0, "sats": 8, "hdop": 1.1, **kw}


def test_posicao_exige_chave(client):
    body = {"lat": -5.05, "lon": -42.79}
    assert client.post("/api/position", json=body).status_code == 401
    assert client.post("/api/position", json=body, headers={"X-API-Key": "errada"}).status_code == 401
    assert client.post("/api/position", json=body, headers=KEY).status_code == 200


def test_posicao_valida_entrada(client):
    h = KEY
    assert client.post("/api/position", json={"lat": 99, "lon": 0}, headers=h).status_code == 422
    assert client.post("/api/position", json={"lat": 1, "lon": 1, "id": "a b"}, headers=h).status_code == 422
    assert client.post("/api/position", json={"fixes": [{"lat": 1, "lon": 1, "speed_kmh": -3}]}, headers=h).status_code == 422


def test_veiculo_aparece_no_estado_com_eta(client):
    f = fix(server.route, 400, age_ms=1500)
    r = client.post("/api/position", json={"id": "v1", "fixes": [f]}, headers=KEY)
    assert r.json() == {"ok": True, "received": 1, "rejected": {}}
    st = client.get("/api/state").json()
    v = st["vehicles"][0]
    assert v["id"] == "v1" and v["status"] == "ok" and 380 < v["s"] < 420
    assert set(v["etas"]) == {s["id"] for s in server.route.stops}
    eta = client.get("/api/eta", params={"stop": "ccn"}).json()
    assert eta[0]["vehicle"] == "v1" and eta[0]["eta_s"] > 0


def test_pontos_ruins_sao_descartados(client):
    r = client.post("/api/position", json={"id": "v1", "fixes": [
        fix(server.route, 400, sats=3), fix(server.route, 400, hdop=9.0)]}, headers=KEY).json()
    assert r["rejected"] == {"poucos_sats": 1, "hdop_alto": 1}
    v = client.get("/api/state").json()["vehicles"][0]
    assert v["status"] == "gps fraco" and v["etas"] == {}      # ESP32 manda, mas sem ponto bom


def test_salto_impossivel_e_descartado(client):
    client.post("/api/position", json={"id": "v1", "fixes": [fix(server.route, 400, age_ms=5000)]}, headers=KEY)
    longe = fix(server.route, 400, age_ms=0)
    longe["lat"] += 0.0045                                      # 500 m em 5 s
    r = client.post("/api/position", json={"id": "v1", "fixes": [longe]}, headers=KEY).json()
    assert r["rejected"] == {"salto": 1}


def test_lote_fora_de_ordem_e_ordenado_pelo_age_ms(client):
    novo, velho = fix(server.route, 500, age_ms=0), fix(server.route, 300, age_ms=20_000)
    client.post("/api/position", json={"id": "v1", "fixes": [novo, velho]}, headers=KEY)
    v = client.get("/api/state").json()["vehicles"][0]
    assert 480 < v["s"] < 520                                   # o último ponto no tempo é o de 500 m


def test_sem_sinal_e_esquecimento(client):
    client.post("/api/position", json={"id": "v1", "fixes": [fix(server.route, 400)]}, headers=KEY)
    v = server.vehicles["v1"]
    v["ts"] = v["rx"] = time.time() - 300
    assert client.get("/api/state").json()["vehicles"][0]["status"] == "sem sinal"
    v["ts"] = v["rx"] = time.time() - 4000
    assert client.get("/api/state").json()["vehicles"] == []   # esquecido após 30 min


def test_logs_gravam_ponto_descartado_com_flag(client, tmp_dir):
    client.post("/api/position", json={"id": "v1", "fixes": [fix(server.route, 400), fix(server.route, 410, sats=2)]}, headers=KEY)
    csvs = list((tmp_dir / "logs").glob("*.csv"))
    assert len(csvs) == 1
    linhas = csvs[0].read_text().strip().splitlines()
    assert linhas[0].split(",")[-1] == "flag"
    assert any(l.endswith("poucos_sats") for l in linhas[1:])


def test_eta_de_parada_inexistente_404(client):
    assert client.get("/api/eta", params={"stop": "xyz"}).status_code == 404


def test_rota_get_e_put(client, tmp_dir, route_data):
    g = client.get("/api/route").json()
    assert g["length_m"] > 1000 and "warnings" in g and all("_peak" not in s for s in g["stops"])

    assert client.put("/api/route", json=route_data).status_code == 401
    assert client.put("/api/route", json=route_data, headers={"X-Admin-Key": "errada"}).status_code == 401

    nova = json.loads(json.dumps(route_data))
    nova["name"] = "Rota editada"
    r = client.put("/api/route", json=nova, headers=ADMIN)
    assert r.status_code == 200 and r.json()["ok"]
    assert json.loads((tmp_dir / "route.json").read_text(encoding="utf-8"))["name"] == "Rota editada"
    assert client.get("/api/route").json()["name"] == "Rota editada"


def test_put_de_rota_invalida_da_400_e_nao_grava(client, tmp_dir, route_data):
    antes = (tmp_dir / "route.json").read_text(encoding="utf-8")
    ruim = json.loads(json.dumps(route_data))
    ruim["stops"][1]["id"] = ruim["stops"][0]["id"]
    r = client.put("/api/route", json=ruim, headers=ADMIN)
    assert r.status_code == 400 and "repetido" in r.json()["detail"]
    assert (tmp_dir / "route.json").read_text(encoding="utf-8") == antes
    assert client.put("/api/route", json={"path": "x"}, headers=ADMIN).status_code == 400


def test_app_estatico_e_health(client):
    assert client.get("/api/health").json()["ok"]
    assert "Fantasm" in client.get("/index.html").text
