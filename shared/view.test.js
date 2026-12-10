// node --test shared/*.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Route } from "./eta.js";
import { bestForStop, deriveVehicles, fmtEta, nearestStop, statusTone, stopsByPass } from "./view.js";

const route = new Route(JSON.parse(readFileSync(new URL("../tests/fixtures/route_teste.json", import.meta.url), "utf-8")));
const NOW = 1_800_000_000;
const vehicleAt = (id, metersBefore, stopId, extra = {}) => ({
  id, speed_kmh: 18, speed_ema_kmh: 18, ts: NOW - 10, rx: NOW - 10, offroute_m: 2, lat: -5.05, lon: -42.79,
  s: (route.stopById(stopId).s - metersBefore + route.length) % route.length, ...extra,
});

test("deriveVehicles: status, idade e ETA descontada da idade", () => {
  const [v] = deriveVehicles(route, [vehicleAt("a", 600, "ccn")], NOW);
  assert.equal(v.vstatus, "ok");
  assert.equal(v.age, 10);
  const cru = route.eta(vehicleAt("a", 600, "ccn"), "ccn", NOW * 1000);
  assert.equal(v.etas.ccn.eta_s, cru.eta_s - 10);
  assert.equal(Object.keys(v.etas).length, route.stops.length);
});

test("deriveVehicles: sem sinal/gps fraco não têm ETA; veículo esquecido some", () => {
  const velho = vehicleAt("velho", 600, "ccn", { ts: NOW - 500, rx: NOW - 500 });
  const fraco = vehicleAt("fraco", 600, "ccn", { ts: NOW - 500, rx: NOW - 5 });
  const antigo = vehicleAt("antigo", 600, "ccn", { ts: NOW - 5000, rx: NOW - 5000 });
  const vs = deriveVehicles(route, [velho, fraco, antigo], NOW);
  assert.deepEqual(vs.map((v) => v.id), ["velho", "fraco"]);
  assert.equal(vs[0].vstatus, "sem sinal");
  assert.equal(vs[1].vstatus, "gps fraco");
  assert.deepEqual(vs[0].etas, {});
  assert.deepEqual(vs[1].etas, {});
});

test("bestForStop escolhe o veículo que chega primeiro; sem veículos = null", () => {
  const vs = deriveVehicles(route, [vehicleAt("longe", 1200, "ccn"), vehicleAt("perto", 300, "ccn")], NOW);
  assert.equal(bestForStop(vs, "ccn").v.id, "perto");
  assert.equal(bestForStop([], "ccn"), null);
  assert.equal(bestForStop(vs, "nao-existe"), null);
});

test("stopsByPass ordena pela próxima passagem", () => {
  const [v] = deriveVehicles(route, [vehicleAt("a", 300, "ccn")], NOW);
  const ordem = stopsByPass(route, v).map((s) => s.id);
  assert.equal(ordem.length, route.stops.length);
  const t = ordem.map((id) => v.etas[id].eta_s);
  assert.deepEqual(t, [...t].sort((a, b) => a - b));
  assert.deepEqual(stopsByPass(route, null).map((s) => s.id), route.stops.map((s) => s.id));
});

test("fmtEta", () => {
  assert.equal(fmtEta(null), "--");
  assert.equal(fmtEta({ status: "na parada" }), "agora");
  assert.equal(fmtEta({ status: "a caminho", eta_min: 0 }), "<1 min");
  assert.equal(fmtEta({ status: "a caminho", eta_min: 7 }), "7 min");
});

test("nearestStop: parada mais próxima e tempo a pé", () => {
  const ccn = route.stopById("ccn");
  const r = nearestStop(route, ccn.lat + 0.0009, ccn.lon); // ~100 m ao norte
  assert.equal(r.stop.id, "ccn");
  assert.ok(Math.abs(r.distance_m - 100) <= 3, `distância ${r.distance_m}`);
  assert.equal(r.walk_min, 1);
  const longe = nearestStop(route, ccn.lat + 0.027, ccn.lon);   // ~3 km, fora do campus
  assert.ok(longe.distance_m > 2000 && longe.walk_min >= 25, `${longe.distance_m} m, ${longe.walk_min} min`);
  const em_cima = nearestStop(route, ccn.lat, ccn.lon);
  assert.equal(em_cima.distance_m, 0);
  assert.equal(em_cima.walk_min, 1, "mínimo de 1 min");
});

test("statusTone", () => {
  assert.equal(statusTone("ok"), "ok");
  assert.equal(statusTone("fora da rota"), "warn");
  assert.equal(statusTone("gps fraco"), "bad");
  assert.equal(statusTone("sem sinal"), "bad");
});
