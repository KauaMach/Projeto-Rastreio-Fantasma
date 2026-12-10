import copy
import json
import math
from datetime import datetime, timezone

import pytest

from eta import TZ, Route, haversine, save_route_atomic


def point_at(route, s):
    s %= route.length
    for i in range(len(route.cum) - 1):
        if route.cum[i + 1] >= s:
            t = (s - route.cum[i]) / ((route.cum[i + 1] - route.cum[i]) or 1)
            (la, lo), (lb, lob) = route.path[i], route.path[i + 1]
            return la + t * (lb - la), lo + t * (lob - lo)
    return route.path[-1]


@pytest.fixture()
def route(route_data):
    return Route(route_data)


NOON = datetime(2026, 12, 10, 12, 0, tzinfo=TZ)
MORNING = datetime(2026, 12, 10, 8, 0, tzinfo=TZ)


def bus(route, stop_id, meters_before, speed=18):
    s = (route.stop_by_id(stop_id)["s"] - meters_before) % route.length
    return {"s": s, "speed_kmh": speed, "speed_ema_kmh": speed}


def test_rota_do_projeto_e_valida(route):
    assert 1500 < route.length < 2500
    assert len(route.stops) == 6
    assert [s["s"] for s in route.stops] == sorted(s["s"] for s in route.stops)


def test_projecao_de_pontos_sobre_o_trajeto(route):
    for s in (0, 100, 500, 1200, route.length - 5):
        lat, lon = point_at(route, s)
        got, off = route.project(lat, lon)
        assert off < 0.5
        d = abs(got - s)
        assert min(d, route.length - d) < 0.5


def test_projecao_usa_posicao_anterior_em_ida_e_volta():
    """Ida e volta pela mesma rua (12 m): sem a posição anterior é impossível saber o lado."""
    lat0, lon0 = -5.05, -42.79
    dlon = 50 / (111_320 * math.cos(math.radians(lat0)))
    off = 12 / 111_000
    path = [[lat0, lon0 + i * dlon] for i in range(9)] + [[lat0 + off, lon0 + i * dlon] for i in reversed(range(9))]
    r = Route({"path": path, "stops": [{"id": "a", "lat": lat0, "lon": lon0 + 3 * dlon}]})
    s_back = r.length * 0.75                       # na perna de volta
    lat, lon = point_at(r, s_back)
    s, _ = r.project(lat, lon, prev_s=s_back - 30)
    assert abs(s - s_back) < 2
    s_out = r.length * 0.25                        # na perna de ida
    lat, lon = point_at(r, s_out)
    s, _ = r.project(lat, lon, prev_s=s_out - 30)
    assert abs(s - s_out) < 2


def test_eta_cresce_com_a_distancia(route):
    etas = [route.eta(bus(route, "ccn", m), "ccn", NOON)["eta_s"] for m in (100, 300, 600, 900)]
    assert etas == sorted(etas) and etas[0] < etas[-1]


def test_na_parada(route):
    e = route.eta(bus(route, "ccn", 0.5, speed=0), "ccn", NOON)
    assert e["status"] == "na parada" and e["eta_s"] == 0


def test_passando_pela_parada_com_o_onibus_andando_nao_e_na_parada(route):
    e = route.eta(bus(route, "ccn", 0.5, speed=18), "ccn", NOON)
    assert e["status"] == "a caminho"


def test_acabou_de_passar_da_parada_leva_uma_volta_inteira(route):
    e = route.eta(bus(route, "ccn", -30), "ccn", NOON)        # 30 m depois da parada
    assert e["distance_m"] > route.length - 100 and e["eta_s"] > 120


def test_parada_critica_pesa_mais_no_horario_de_pico(route):
    v = bus(route, "ccn", 1000)                               # RU (crítico) fica no caminho
    pico, fora = route.eta(v, "ccn", NOON), route.eta(v, "ccn", MORNING)
    assert "ru1" in pico["stops_before"] or "ru2" in pico["stops_before"]
    assert pico["eta_s"] > fora["eta_s"]


def test_horario_e_sempre_o_de_teresina_mesmo_com_hora_em_utc(route):
    v = bus(route, "ccn", 1000)
    meio_dia_utc = datetime(2026, 12, 10, 15, 0, tzinfo=timezone.utc)      # = 12:00 em Teresina
    assert route.eta(v, "ccn", meio_dia_utc) == route.eta(v, "ccn", NOON)
    meio_dia_em_utc_errado = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)   # = 09:00 em Teresina
    assert route.eta(v, "ccn", meio_dia_em_utc_errado) == route.eta(v, "ccn", datetime(2026, 12, 10, 9, 0, tzinfo=TZ))


def test_velocidade_por_trecho_calibrada_muda_a_previsao(route_data):
    lenta = copy.deepcopy(route_data)
    for st in lenta["stops"]:
        st["approach_speed_kmh"] = 9
    a, b = Route(route_data), Route(lenta)
    v = bus(a, "ccn", 900, speed=0)
    assert b.eta(v, "ccn", NOON)["eta_s"] > a.eta(v, "ccn", NOON)["eta_s"]


def test_sem_posicao_ou_parada_desconhecida_devolve_none(route):
    assert route.eta({"s": None}, "ccn") is None
    assert route.eta(bus(route, "ccn", 100), "nao-existe") is None


@pytest.mark.parametrize("mutate", [
    lambda d: d.update(path=d["path"][:2]),
    lambda d: d["path"].__setitem__(0, [95, 0]),
    lambda d: d.update(stops=[]),
    lambda d: d["stops"][1].update(id=d["stops"][0]["id"]),
    lambda d: d["stops"][0].update(dwell_s=-1),
    lambda d: d["config"].update(peak_windows=[["25:00", "26:00"]]),
    lambda d: d["config"].update(cruise_speed_kmh=0),
])
def test_rota_invalida_e_recusada(route_data, mutate):
    mutate(route_data)
    with pytest.raises(ValueError):
        Route(route_data)


def test_parada_longe_do_trajeto_gera_aviso(route_data):
    route_data["stops"][0]["lat"] += 0.01
    assert any("do trajeto" in w for w in Route(route_data).warnings)


def test_salvar_rota_e_atomico(tmp_path, route_data):
    f = tmp_path / "route.json"
    save_route_atomic(f, route_data)
    assert json.loads(f.read_text(encoding="utf-8"))["path"] == route_data["path"]
    assert list(tmp_path.iterdir()) == [f]                    # sem sobra de arquivo temporário


def test_haversine():
    assert haversine(0, 0, 0, 0) == 0
    assert haversine(0, 0, 0, 1) == pytest.approx(111_195, rel=1e-3)
