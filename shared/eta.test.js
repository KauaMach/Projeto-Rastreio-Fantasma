// Compara shared/eta.js com o Python (golden.json, gerado por tools/gen_golden.py).
//   node --test shared/
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Route, ageAdjust, haversine, localMinuteOfDay, pyRound } from "./eta.js";

const golden = JSON.parse(readFileSync(new URL("./golden.json", import.meta.url), "utf-8"));

const close = (a, b, eps, msg) =>
  assert.ok(Math.abs(a - b) <= eps, `${msg}: JS=${a} Python=${b} (dif ${Math.abs(a - b)})`);

for (const g of golden.routes) {
  test(`rota ${g.name}: geometria e paradas`, () => {
    const r = new Route(g.data);
    close(r.length, g.expect.length, 1e-6, "comprimento");
    assert.equal(r.cum.length, g.expect.cum.length);
    r.cum.forEach((c, i) => close(c, g.expect.cum[i], 1e-6, `cum[${i}]`));
    assert.deepEqual(r.warnings, g.expect.warnings);
    assert.equal(r.stops.length, g.expect.stops.length);
    r.stops.forEach((st, i) => {
      assert.equal(st.id, g.expect.stops[i].id);
      close(st.s, g.expect.stops[i].s, 1e-6, `s da parada ${st.id}`);
      close(st.offroute_m, g.expect.stops[i].offroute_m, 0.06, `offroute da parada ${st.id}`);
    });
  });

  test(`rota ${g.name}: projeção (${g.projections.length} casos)`, () => {
    const r = new Route(g.data);
    g.projections.forEach((c, i) => {
      const [s, d] = c.prev_s === null ? r.project(c.lat, c.lon) : r.project(c.lat, c.lon, c.prev_s, c.max_ahead);
      close(s, c.s, 1e-6, `caso ${i} s`);
      close(d, c.d, 1e-6, `caso ${i} d`);
    });
  });

  test(`rota ${g.name}: ETA (${g.etas.length} casos)`, () => {
    const r = new Route(g.data);
    g.etas.forEach((c, i) => {
      const e = r.eta(c.v, c.stop, c.now_ms);
      const where = `caso ${i} (parada ${c.stop}, s=${c.v.s})`;
      if (c.eta === null) return assert.equal(e, null, where);
      assert.equal(e.status, c.eta.status, where);
      assert.equal(e.eta_s, c.eta.eta_s, `${where} eta_s`);
      assert.equal(e.eta_min, c.eta.eta_min, `${where} eta_min`);
      assert.equal(e.distance_m, c.eta.distance_m, `${where} distance_m`);
      assert.deepEqual(e.stops_before, c.eta.stops_before, `${where} stops_before`);
    });
  });
}

test("rotas inválidas são recusadas como no Python", () => {
  assert.ok(golden.invalid_routes.length >= 10);
  for (const c of golden.invalid_routes) {
    assert.throws(() => new Route(c.data), Error, `deveria recusar: ${c.name}`);
  }
});

test("rota inválida: tipos que o JSON não gera na prática", () => {
  assert.throws(() => new Route(null));
  assert.throws(() => new Route([]));
  assert.throws(() => new Route({}));
});

test("utilidades", () => {
  assert.equal(pyRound(0.5), 0);
  assert.equal(pyRound(1.5), 2);
  assert.equal(pyRound(2.5), 2);
  assert.equal(pyRound(-2.5), -2);
  assert.equal(pyRound(2.4), 2);
  assert.equal(pyRound(2.6), 3);
  close(haversine(-5.05, -42.79, -5.05, -42.79), 0, 1e-9, "mesmo ponto");
  close(haversine(0, 0, 0, 1), 111194.9, 1, "1 grau de longitude no equador");
  // 12:00 em Teresina (UTC-3) = 15:00 UTC
  assert.equal(localMinuteOfDay(Date.UTC(2026, 11, 10, 15, 0)), 12 * 60);
  assert.equal(localMinuteOfDay(Date.UTC(2026, 11, 10, 2, 30)), 23 * 60 + 30); // dia anterior
});

test("ageAdjust desconta a idade do ponto", () => {
  const e = { stop_id: "a", distance_m: 500, eta_s: 300, eta_min: 5, stops_before: [], status: "a caminho" };
  assert.equal(ageAdjust(e, 20).eta_s, 280);
  assert.equal(ageAdjust(e, 20).eta_min, 5);          // 280 s = 4,67 min
  assert.equal(ageAdjust(e, 400).eta_s, 0);
  assert.equal(ageAdjust(e, 400).eta_min, 0);
  assert.equal(ageAdjust(e, -5).eta_s, 300);          // idade negativa (relógio adiantado) não aumenta o ETA
  const aqui = { ...e, eta_s: 0, status: "na parada" };
  assert.equal(ageAdjust(aqui, 50), aqui);
});
